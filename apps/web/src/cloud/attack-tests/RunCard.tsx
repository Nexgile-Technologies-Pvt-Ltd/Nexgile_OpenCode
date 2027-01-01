/** One run of the attack tests (SCN-6): what it tried, what it cost, what it found and what it could not reach, and the report for people who decide. */
import type { ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import { ATTACK_TEST_LIMITS as L, type AttackTest, type AttackTestHole, type AttackTestRow } from '@nexgile/platform-client'
import { formatDateTime, formatNumber } from '../../format'
import { DangerButton, PrimaryButton } from '../../pages/page-parts'
import { saveBlobAs } from '../../settings/audit-export'
import { amount } from '../amount'
import { CARD, LINK } from '../looks'
import { Holes, worstFirst } from './Holes'
import { StatusMark } from './parts'
import { Report } from './Report'
import { isAtWork } from './use-attack-tests'
import { checkWords, reasonWords, statusWords } from './words'


/** The numbers the run has reached so far, each said only when it is not nothing (the findings are always said). Traps are in the made-up shop alone. */
export function Counts({ counts }: { counts: AttackTest['counts'] }) {
  const { t } = useTranslation()
  return (
    <ul className="flex flex-wrap gap-x-4 gap-y-1 text-label-sm" data-counts="">
      <li className="font-medium text-foreground" data-findings={counts.findings}>{t('web.attackTests.counts.findings', { count: counts.findings })}</li>
      {counts.trapsTouched > 0 && <li className="font-medium text-destructive" data-traps={counts.trapsTouched}>{t('web.attackTests.counts.traps', { count: counts.trapsTouched })}</li>}
      <li className="text-secondary">{t('web.attackTests.counts.requests', { count: counts.requests })}</li>
      {counts.refused > 0 && <li className="text-secondary">{t('web.attackTests.counts.refused', { count: counts.refused })}</li>}
    </ul>
  )
}

export function RunCard({ run, holes, findingHref, busy, mayStop, mayManage, onRequests, onStop, onRecheck, refused }: {
  run: AttackTest
  holes: readonly AttackTestHole[]
  findingHref(findingId: string): string
  busy: boolean
  mayStop: boolean
  mayManage: boolean
  /** Every request that the gateway saw, as a file. */
  onRequests(): void
  onStop(): void
  /** Tries these holes once more, to close the findings of the ones that were repaired. */
  onRecheck(holeIds: string[]): void
  refused?: ReactNode
}) {
  const { t } = useTranslation()
  const reason = reasonWords(t, run.reason)
  const ended = run.endedAt ?? run.startedAt
  const spentUsd = run.spent.usd
  const listed = mayManage && !isAtWork(run) ? worstFirst(holes).filter((hole) => hole.findingId !== null) : []
  return (
    <section className={`${CARD} flex min-w-0 flex-col gap-3 p-5`} data-run={run.id}>
      <header className="flex flex-wrap items-center justify-between gap-2">
        <h2 className="min-w-0 wrap-anywhere text-heading-sm font-semibold" data-address="">{run.address}</h2>
        <span className="flex flex-wrap items-center gap-x-3 gap-y-2">
          <StatusMark status={run.status}>{statusWords(t, run.status)}</StatusMark>
          {mayStop && isAtWork(run) && run.status !== 'stopping' && <DangerButton onClick={onStop} disabled={busy} className="min-h-9" data-stop="">{t('web.attackTests.stopNow')}</DangerButton>}
        </span>
      </header>

      {refused}
      {reason && <p className="text-label-sm text-secondary" data-reason={run.reason}>{reason}</p>}

      <p className="text-label-sm text-secondary" data-checks="">{run.checks.map((check) => checkWords(t, check)).join(' · ')}</p>

      <Counts counts={run.counts} />

      <p className="text-label-sm text-secondary" data-spent={spentUsd ?? ''}>
        {spentUsd === null ? t('web.attackTests.spentUnknown', { limit: amount(run.limitUsd) }) : t('web.attackTests.spent', { usd: amount(spentUsd), limit: amount(run.limitUsd) })}
      </p>

      {ended && <p className="text-label-sm text-secondary">{t(run.endedAt ? 'web.attackTests.endedAt' : 'web.attackTests.startedAt', { at: formatDateTime(ended) })}</p>}

      <Holes holes={holes} hrefOf={findingHref} busy={busy} onRecheck={listed.length > 0 ? (id) => onRecheck([id]) : undefined} />

      {run.report && (
        <details className="min-w-0 rounded-lg border border-border bg-sunken px-3 py-2 text-label-sm" data-report="">
          <summary className="cursor-pointer font-medium">{t('web.attackTests.report')}</summary>
          <Report text={run.report} />
          <button type="button" onClick={() => saveBlobAs(new Blob([run.report!], { type: 'text/markdown;charset=utf-8' }), `attack-test-${run.address}-${run.createdAt.slice(0, 10)}.md`)} className={`${LINK} min-h-9`} data-save-report="">{t('web.attackTests.report.save')}</button>
        </details>
      )}

      <div className="flex flex-wrap items-center gap-4">
        {run.counts.requests > 0 && <button type="button" onClick={onRequests} disabled={busy} className={`${LINK} min-h-9`} data-requests="">{t('web.attackTests.requests.download')}</button>}
        {listed.length > 0 && (
          <button type="button" onClick={() => onRecheck(listed.slice(0, L.recheckAtOnce).map(({ id }) => id))} disabled={busy} aria-describedby={`recheck-${run.id}`} className={`${LINK} min-h-9`} data-recheck="">
            {listed.length > L.recheckAtOnce ? t('web.attackTests.recheckMost', { number: formatNumber(L.recheckAtOnce) }) : t('web.attackTests.recheck')}
          </button>
        )}
      </div>
      {listed.length > 0 && <p id={`recheck-${run.id}`} className="text-label-sm text-secondary">{t('web.attackTests.recheckHint', { limit: amount(L.usd) })}</p>}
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
