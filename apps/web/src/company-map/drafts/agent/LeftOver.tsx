/** What a draft does not hold (DRF-1): the tables that it left out, each with its reason, and what it could not find out. Nobody has to open it to decide, so the tables are closed first. */
import { ChevronRight } from 'lucide-react'
import { useId } from 'react'
import { useTranslation } from 'react-i18next'
import { type CompanyMapDraftLeftOut, type CompanyMapDraftRun, MAP_DRAFT_LEFT_OUT, MAP_DRAFT_LIMITS } from '@nexgile/platform-client'
import { written } from '@nexgile/agent-spec/signs'
import { formatNumber } from '../../../format'
import { CARD, SECTION_TITLE } from '../../../studio/layout'
import { useSourceName } from '../../sources'
import { ToDatabase } from '../../ToDatabase'
import { pointWords } from './run-words'

export function LeftOver({ run: { leftOut, openPoints } }: { run: Pick<CompanyMapDraftRun, 'leftOut' | 'openPoints'> }) {
  const { t } = useTranslation()
  const nameOf = useSourceName()
  const id = useId()
  return (
    <>
      {openPoints.length > 0 && (
        <section aria-labelledby={`${id}-points`} className={CARD} data-open-points={openPoints.length}>
          <h2 id={`${id}-points`} className={SECTION_TITLE}>{t('companyMap.agent.point.title')}</h2>
          <ul className="flex min-w-0 list-disc flex-col gap-1.5 ps-5 text-label-sm">{openPoints.map((point, at) => <li key={at} className="wrap-anywhere" data-point={point.why}>{pointWords(t, point, nameOf)}{point.why === 'clock_unsaid' && point.source !== null && <>{' '}<ToDatabase source={point.source} /></>}</li>)}</ul>
        </section>
      )}
      {leftOut.length > 0 && (
        <section aria-labelledby={`${id}-out`} className={CARD} data-left-out={leftOut.length}>
          <div className="flex min-w-0 flex-wrap items-baseline justify-between gap-x-4 gap-y-1">
            <h2 id={`${id}-out`} className={SECTION_TITLE}>{t('companyMap.agent.leftOut.title')}</h2>
            <p className="text-label-sm text-secondary tabular-nums">{t(leftOut.length >= MAP_DRAFT_LIMITS.leftOut ? 'companyMap.agent.leftOut.atLeast' : 'companyMap.agent.count.tables', { count: leftOut.length, number: formatNumber(leftOut.length) })}</p>
          </div>
          <div className="flex min-w-0 flex-col">
            {MAP_DRAFT_LEFT_OUT.map((why) => [why, leftOut.filter((one) => one.why === why)] as const).filter(([, tables]) => tables.length > 0).map(([why, tables]) => <Because key={why} why={why} tables={tables} nameOf={nameOf} />)}
          </div>
        </section>
      )}
    </>
  )
}

function Because({ why, tables, nameOf }: { why: CompanyMapDraftLeftOut['why']; tables: readonly CompanyMapDraftLeftOut[]; nameOf: (key: string) => string }) {
  const { t } = useTranslation()
  return (
    <details className="group min-w-0 border-t border-border first:border-t-0" data-left-why={why}>
      <summary className="flex min-h-9 cursor-pointer list-none items-center gap-2 rounded-sm text-label-sm outline-none focus-visible:ring-2 focus-visible:ring-accent pointer-coarse:min-h-11">
        <ChevronRight aria-hidden="true" className="size-4 shrink-0 text-secondary group-open:rotate-90 rtl:-scale-x-100" />
        <span className="min-w-0 flex-1 wrap-anywhere">{t(`companyMap.agent.leftOut.why.${why}`)}</span>
        <span className="text-secondary tabular-nums">{t('companyMap.agent.count.tables', { count: tables.length, number: formatNumber(tables.length) })}</span>
      </summary>
      <ul className="flex min-w-0 flex-col gap-1 pb-3 ps-6 text-label-sm">
        {tables.map(({ source, table, instead, said }) => (
          <li key={`${source} ${table}`} className="wrap-anywhere">
            <bdi className="font-mono text-label-sm">{written(table)}</bdi> <span className="text-secondary">{nameOf(source)}</span>
            {instead !== null && <span className="text-secondary"> · {t('companyMap.agent.leftOut.instead', { table: written(instead) })}</span>}
            {said !== null && <span className="block text-secondary">{written(said)}</span>}
          </li>
        ))}
      </ul>
    </details>
  )
}
