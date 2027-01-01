/** One run of the attack tests (SCN-6): what it tried, what it cost, what it found and what it could not reach, and the report for people who decide. */
import type { ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import type { AttackTest, AttackTestHole, AttackTestRow } from '@nexgile/platform-client'
import { formatDate } from '../../format'
import { PrimaryButton } from '../../pages/page-parts'
import { amount } from '../amount'
import { CARD, LINK } from '../looks'
import { Holes } from './Holes'
import { StatusMark } from './parts'
import { isAtWork } from './use-attack-tests'
import { checkWords, reasonWords, statusWords } from './words'


/** The numbers the run has reached so far, each said only when it is not nothing (findings and touched traps are always said). */
function Counts({ counts }: { counts: AttackTest['counts'] }) {
  const { t } = useTranslation()
  return (
    <ul className="flex flex-wrap gap-x-4 gap-y-1 text-label-sm" data-counts="">
      <li className="font-medium text-foreground" data-findings={counts.findings}>{t('web.attackTests.counts.findings', { count: counts.findings })}</li>
      <li className={counts.trapsTouched > 0 ? 'font-medium text-destructive' : 'text-secondary'} data-traps={counts.trapsTouched}>{t('web.attackTests.counts.traps', { count: counts.trapsTouched })}</li>
      <li className="text-secondary">{t('web.attackTests.counts.requests', { count: counts.requests })}</li>
      {counts.refused > 0 && <li className="text-secondary">{t('web.attackTests.counts.refused', { count: counts.refused })}</li>}
    </ul>
  )
}

export function RunCard({ run, holes, findingHref, busy, mayStop, mayManage, requestsHref, onStop, onRecheck, refused }: {
  run: AttackTest
  holes: readonly AttackTestHole[]
  findingHref(findingId: string): string
  busy: boolean
  mayStop: boolean
  mayManage: boolean
  /** Where every request the gateway saw can be downloaded. */
  requestsHref: string
  onStop(): void
  /** Re-run the checks of the holes that became findings, to close the ones that were repaired. */
  onRecheck(): void
  refused?: ReactNode
}) {
  const { t } = useTranslation()
  const reason = reasonWords(t, run.reason)
  const ended = run.endedAt ?? run.startedAt
  const spentUsd = run.spent.usd
  return (
    <section className={`${CARD} flex min-w-0 flex-col gap-3 p-5`} data-run={run.id}>
      <header className="flex flex-wrap items-center justify-between gap-2">
        <h2 className="min-w-0 wrap-anywhere text-heading-sm font-semibold" data-address="">{run.address}</h2>
        <StatusMark status={run.status}>{statusWords(t, run.status)}</StatusMark>
      </header>

      {reason && <p className="text-label-sm text-secondary" data-reason={run.reason}>{reason}</p>}

      <p className="text-label-sm text-secondary" data-checks="">{run.checks.map((check) => checkWords(t, check)).join(' · ')}</p>

      <Counts counts={run.counts} />

      <p className="text-label-sm text-secondary" data-spent={spentUsd ?? ''}>
        {spentUsd === null ? t('web.attackTests.spentUnknown', { limit: amount(run.limitUsd) }) : t('web.attackTests.spent', { usd: amount(spentUsd), limit: amount(run.limitUsd) })}
      </p>

      {ended && <p className="text-label-sm text-secondary">{t(run.endedAt ? 'web.attackTests.endedAt' : 'web.attackTests.startedAt', { at: formatDate(ended) })}</p>}

      <Holes holes={holes} hrefOf={findingHref} />

      {run.report && (
        <details className="min-w-0 rounded-lg border border-border bg-sunken px-3 py-2 text-label-sm" data-report="">
          <summary className="cursor-pointer font-medium">{t('web.attackTests.report')}</summary>
          <pre className="mt-2 min-w-0 overflow-x-auto whitespace-pre-wrap wrap-anywhere font-mono text-label-sm">{run.report}</pre>
        </details>
      )}

      <div className="flex flex-wrap items-center gap-4">
        {run.counts.requests > 0 && <a href={requestsHref} className={LINK} data-requests="">{t('web.attackTests.requests.download')}</a>}
        {mayStop && isAtWork(run) && <PrimaryButton onClick={onStop} disabled={busy} className="min-h-9" data-stop="">{t('web.attackTests.stop')}</PrimaryButton>}
        {mayManage && !isAtWork(run) && holes.some((hole) => hole.findingId !== null) && (
          <button type="button" onClick={onRecheck} disabled={busy} className={`${LINK} min-h-9`} data-recheck="" title={t('web.attackTests.recheckHint')}>{t('web.attackTests.recheck')}</button>
        )}
      </div>

      {refused}
    </section>
  )
}

export function NoRunYet({ mayStart, onStart }: { mayStart: boolean; onStart(): void }) {
  const { t } = useTranslation()
  return (
    <div className={`${CARD} flex min-w-0 flex-col items-start gap-3 p-5`} data-no-run="">
      <p className="text-label text-secondary">{t('web.attackTests.noRuns')}</p>
      {mayStart && <PrimaryButton onClick={onStart} className="min-h-9" data-start="">{t('web.attackTests.start')}</PrimaryButton>}
    </div>
  )
}
