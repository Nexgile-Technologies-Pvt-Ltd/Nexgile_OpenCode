/**
 * "What it went to" of Settings > Usage and plan (CTL-2, docs/cloud/budgets.md, "The report"): what was used in a month, by group, person, repository, model or
 * kind of work, with the month before beside it, as a table and as a file. The lines of each make the same sum.
 */
import { useId, useMemo, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Download } from 'lucide-react'
import { BUDGET_REPORT_BY, type BudgetReport, type BudgetReportBy, type BudgetReportLine } from '@nexgile/platform-client'
import { formatMonth } from '../format'
import { SecondaryButton } from '../pages/page-parts'
import { LoadFailed } from '../settings/components/LoadFailed'
import { ProblemNotice } from '../settings/components/ProblemNotice'
import { ListSearch } from '../settings/components/SettingsList'
import { SettingsLoading } from '../settings/components/SettingsLoading'
import { usePagedList } from '../settings/components/use-paged-list'
import { useSettled } from '../settings/components/use-settled'
import { serverNow } from '../server-clock'
import { nameProps } from '../shell/display'
import { platform } from '../shell/platform'
import { lineName, REPORT_KEYS, reportMonths } from './groups-model'
import { usd } from './model'
import { BOX } from './parts'
import { useReportFile } from './report-file'

const SEARCH_FROM = 8
const SELECT = 'h-9 max-w-full min-w-0 rounded-md border border-[color:var(--border-control)] bg-background px-2 text-label-sm text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent'
const CELL = 'px-3 py-2 align-top'
const NUMBER = `${CELL} text-right tabular-nums whitespace-nowrap`

type Head = Pick<BudgetReport, 'month' | 'before' | 'goesOn' | 'totalUsd' | 'totalBeforeUsd' | 'shown'>

export function ReportCard({ orgId, timeZone, isPersonal }: { orgId: string; timeZone: string; /** One person, and no groups. */ isPersonal: boolean }) {
  const { t, i18n } = useTranslation()
  const locale = i18n.language || 'en'
  const id = useId()
  const choices = isPersonal ? BUDGET_REPORT_BY.filter(by => by !== 'group' && by !== 'person') : BUDGET_REPORT_BY
  const [by, setBy] = useState<BudgetReportBy>(choices[0]!)
  const [month, setMonth] = useState('')
  const [search, setSearch] = useState('')
  const [head, setHead] = useState<Head | null>(null)
  const q = useSettled(search.trim(), 250)
  const months = useMemo(() => reportMonths(serverNow(), timeZone, locale), [timeZone, locale])
  const [snapshot, list] = usePagedList<BudgetReportLine>(
    `budget-report:${orgId}:${by}:${month}:${q}`,
    async cursor => {
      const { items, nextCursor, ...rest } = await platform.call('budgets.report', { params: { orgId }, query: { by, ...(month ? { month } : {}), ...(q ? { q } : {}), ...(cursor ? { cursor } : {}) } })
      setHead(rest)
      return { items, nextCursor }
    },
    { keyOf: line => line.key, quiet: true },
  )
  const file = useReportFile(orgId)
  const isEmpty = snapshot.status === 'ready' && snapshot.items.length === 0
  return (
    <section aria-labelledby={id} className={`${BOX} flex flex-col gap-3 text-label-sm`} data-budget-report={by}>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h3 id={id} className="text-label font-semibold">{t('web.budgets.report.title')}</h3>
        <SecondaryButton onClick={() => void file.save(by, month || undefined)} disabled={file.isBusy || head?.shown === false} aria-busy={file.isBusy} aria-describedby={id} className="gap-1.5" data-report-file="">
          <Download aria-hidden="true" className="size-3.5" />{t(file.isBusy ? 'web.budgets.report.saving' : 'web.budgets.report.file')}
        </SecondaryButton>
      </div>
      <div className="flex flex-wrap items-end gap-3">
        <label className="flex min-w-0 flex-col gap-1.5">
          <span className="font-medium">{t('web.budgets.report.by')}</span>
          <select value={by} onChange={event => { setSearch(''); setBy(event.target.value as BudgetReportBy) }} className={SELECT} data-report-by="">
            {choices.map(choice => <option key={choice} value={choice}>{t(REPORT_KEYS[choice])}</option>)}
          </select>
        </label>
        <label className="flex min-w-0 flex-col gap-1.5">
          <span className="font-medium">{t('web.budgets.period.month')}</span>
          <select value={month} onChange={event => setMonth(event.target.value)} className={SELECT} data-report-month="">
            {months.map((m, i) => <option key={m.month} value={i === 0 ? '' : m.month}>{m.name}</option>)}
          </select>
        </label>
      </div>
      {file.problem && !file.problem.silent && <ProblemNotice problem={file.problem} />}
      {(snapshot.items.length > SEARCH_FROM || search !== '') && <ListSearch label={t('web.budgets.report.search')} value={search} onChange={setSearch} />}
      {snapshot.status === 'loading' && <SettingsLoading />}
      {snapshot.status === 'error' && <LoadFailed error={snapshot.error} onRetry={() => void list.load()} name="budget-report" />}
      {isEmpty && <p role="status" className="text-secondary" data-report-empty="">{t(head?.shown === false ? 'web.budgets.report.notShown' : q ? 'web.budgets.report.nothingFound' : 'web.budgets.report.empty')}</p>}
      {head && snapshot.items.length > 0 && (
        <div className="relative overflow-x-auto rounded-md border border-border" role="region" aria-labelledby={id} tabIndex={0}>
          <table className="w-full border-collapse text-left" data-report-lines={snapshot.items.length}>
            <thead className="bg-sunken text-secondary">
              <tr>
                <th scope="col" className="px-3 py-2 font-medium">{t(REPORT_KEYS[by])}</th>
                <th scope="col" className="px-3 py-2 text-right font-medium">{head.goesOn ? t('web.budgets.report.untilNow') : formatMonth(head.month, { locale })}</th>
                <th scope="col" className="px-3 py-2 text-right font-medium">{formatMonth(head.before, { locale })}</th>
              </tr>
            </thead>
            <tbody>
              {snapshot.items.map(line => <Line key={line.key} line={line} by={by} locale={locale} />)}
            </tbody>
            <tfoot>
              <tr className="border-t border-border font-semibold" data-report-total={head.totalUsd}>
                <th scope="row" className={CELL}>{t('web.budgets.report.total')}</th>
                <td className={NUMBER}>{usd(head.totalUsd, locale, t)}</td>
                <td className={NUMBER}>{usd(head.totalBeforeUsd, locale, t)}</td>
              </tr>
            </tfoot>
          </table>
        </div>
      )}
      {snapshot.hasMore && <SecondaryButton className="self-start" onClick={() => void list.loadMore()} disabled={snapshot.loadingMore} aria-busy={snapshot.loadingMore} data-report-more="">{t(snapshot.loadingMore ? 'web.shell.loading' : 'web.settings.table.loadMore')}</SecondaryButton>}
      {by === 'group' && !isEmpty && <p className="text-secondary">{t('web.budgets.report.groupHint')}</p>}
    </section>
  )
}

function Line({ line, by, locale }: { line: BudgetReportLine; by: BudgetReportBy; locale: string }) {
  const { t } = useTranslation()
  const { name, isTyped } = lineName(line, by, t)
  return (
    <tr className="border-t border-border" data-report-line={line.key} data-report-kind={line.kind}>
      <th scope="row" className={`${CELL} font-normal wrap-anywhere`}>
        <span {...(isTyped ? nameProps(name, 300) : { children: name })} />
        {line.isGone && line.name && <span className="block text-secondary">{t(by === 'person' ? 'web.budgets.report.isGonePerson' : 'web.budgets.report.isGone')}</span>}
      </th>
      <td className={NUMBER}>{usd(line.usedUsd, locale, t)}</td>
      <td className={`${NUMBER} text-secondary`}>{usd(line.beforeUsd, locale, t)}</td>
    </tr>
  )
}
