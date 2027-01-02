/** The numbers of a month (PRQ-2): the four sums at the top of the page, and the table by repository, which can be saved as a file. */
import { useMemo, useState, type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import { ChartColumn, Download } from 'lucide-react'
import type { ReviewOverviewRepository } from '@nexgile/platform-client'
import { formatDollars, formatMonth, formatNumber, formatPercent } from '../../../format'
import { SecondaryButton } from '../../../pages/page-parts'
import { apart } from '../../../shell/display'
import { platform } from '../../../shell/platform'
import { spreadsheetSeparator } from '../../../specs/spreadsheet'
import { saveBlobAs } from '../../audit-export'
import { ProblemNotice } from '../../components/ProblemNotice'
import { SettingsCard } from '../../components/SettingsCard'
import { ListEmpty, ListSearch } from '../../components/SettingsList'
import { SettingsTable, type SettingsColumn } from '../../components/SettingsTable'
import { reportSettingsProblem } from '../../settings-crash'
import type { SettingsProblem } from '../../settings-errors'
import { RepositoryName, useLongList } from './parts'
import { closedPercent, fileMonths, fileName, hasNumbers, monthSums, reviewSettingsProblem, type FileRange } from './review-model'

function Tile({ name, label, value, children }: { name: string; label: string; value: string; children: ReactNode }) {
  return (
    <div className="flex min-w-0 flex-col gap-0.5 rounded-lg border border-border bg-raised p-4 shadow-lift-1" data-review-sum={name}>
      <dt className="text-label-sm text-secondary">{label}</dt>
      <dd className="flex min-w-0 flex-col gap-0.5">
        <span className="text-2xl font-semibold tabular-nums wrap-anywhere" data-review-sum-value="">{value}</span>
        <span className="text-label-sm text-secondary wrap-anywhere">{children}</span>
      </dd>
    </div>
  )
}

/** What the reviews of the month came to, over every repository that the person sees. `isNow`: the month that goes on. */
export function Sums({ repositories, month, isNow }: { repositories: readonly ReviewOverviewRepository[]; month: string; isNow: boolean }) {
  const { t, i18n } = useTranslation()
  const locale = i18n.language || 'en'
  const sums = useMemo(() => monthSums(repositories), [repositories])
  const number = (n: number) => formatNumber(n, { locale })
  return (
    <dl className="grid min-w-0 grid-cols-2 gap-3 max-[16rem]:grid-cols-1 xl:grid-cols-4" data-review-sums={month}>
      <Tile name="pullRequests" label={isNow ? t('web.settings.review.sum.thisMonth') : t('web.settings.review.sum.inMonth', { month: formatMonth(month, { locale }) })} value={number(sums.pullRequests)}>
        {t('web.settings.review.sum.repositories', { count: sums.repositories, number: number(sums.repositories) })}
      </Tile>
      <Tile name="must" label={t('web.settings.review.sum.must')} value={number(sums.must)}>{t('web.settings.review.sum.repaired', { count: sums.mustSolved, number: number(sums.mustSolved) })}</Tile>
      <Tile name="closed" label={t('web.settings.review.sum.closed')} value={formatPercent(closedPercent(sums), { locale })}>{t('web.settings.review.sum.closedHint')}</Tile>
      <Tile name="cost" label={t('web.settings.review.sum.cost')} value={formatDollars(sums.costUsd, { locale })}>
        {sums.pullRequests > 0 ? t('web.settings.review.sum.each', { amount: formatDollars(sums.costUsd / sums.pullRequests, { locale }) }) : t('web.settings.review.sum.currency')}
      </Tile>
    </dl>
  )
}

export function NumbersCard({ orgId, slug, repositories, month }: { orgId: string; slug: string; repositories: readonly ReviewOverviewRepository[]; month: string }) {
  const { t, i18n } = useTranslation()
  const locale = i18n.language || 'en'
  const rows = useMemo(() => repositories.filter(hasNumbers).sort((a, b) => b.numbers.pullRequests - a.numbers.pullRequests || b.numbers.costUsd - a.numbers.costUsd), [repositories])
  const list = useLongList(rows)
  const [range, setRange] = useState<FileRange>('month')
  const [isSaving, setSaving] = useState(false)
  const [problem, setProblem] = useState<SettingsProblem | null>(null)
  const columns = useMemo<SettingsColumn<ReviewOverviewRepository>[]>(() => {
    const count = (key: string, header: string, of: (r: ReviewOverviewRepository) => number, wideOnly?: SettingsColumn<ReviewOverviewRepository>['wideOnly']): SettingsColumn<ReviewOverviewRepository> => ({ key, header, wideOnly, className: 'align-top tabular-nums', cell: (r) => formatNumber(of(r), { locale }) })
    return [
      { key: 'repository', header: t('web.settings.review.column.repository'), className: 'align-top', cell: (r) => <RepositoryName repository={r} /> },
      count('pullRequests', t('web.settings.review.column.pullRequests'), (r) => r.numbers.pullRequests),
      count('must', t('web.settings.review.column.must'), (r) => r.numbers.must, true),
      count('should', t('web.settings.review.column.should'), (r) => r.numbers.should, 'xl'),
      count('note', t('web.settings.review.column.notes'), (r) => r.numbers.note, 'xl'),
      count('solved', t('web.settings.review.column.repaired'), (r) => r.numbers.solved, 'lg'),
      count('closed', t('web.settings.review.column.closed'), (r) => r.numbers.closed, 'lg'),
      { key: 'cost', header: t('web.settings.review.column.cost'), className: 'align-top tabular-nums', cell: (r) => formatDollars(r.numbers.costUsd, { locale }) },
      { key: 'each', header: t('web.settings.review.column.each'), className: 'align-top tabular-nums', wideOnly: true, cell: (r) => (r.numbers.pullRequests > 0 ? formatDollars(r.numbers.costUsd / r.numbers.pullRequests, { locale }) : null) },
    ]
  }, [locale, t])

  async function save() {
    if (isSaving) return
    setSaving(true)
    setProblem(null)
    const months = fileMonths(range, month)
    try {
      const answer = await platform.download('reviews.numbers.export', { params: { orgId }, query: { ...months, separator: spreadsheetSeparator() } })
      saveBlobAs(await answer.blob(), fileName(slug, months))
    } catch (error) {
      const found = reviewSettingsProblem(error)
      if (found.key.startsWith('web.common.unexpected')) reportSettingsProblem(error, 'automatic-review')
      setProblem(found)
    } finally {
      setSaving(false)
    }
  }

  const name = formatMonth(month, { locale })
  return (
    <SettingsCard
      id="review-numbers"
      icon={ChartColumn}
      title={t('web.settings.review.numbers', { month: name })}
      subtitle={t('web.settings.review.numbersHint')}
      toolbar={rows.length > 1 ? <ListSearch label={t('web.settings.review.search')} value={list.text} onChange={list.search} /> : undefined}
      footer={
        <div className="flex min-w-0 flex-col gap-2">
          <div className="flex min-w-0 flex-wrap items-center gap-2">
            <label className="flex min-w-0 flex-wrap items-center gap-2 text-label-sm">
              <span>{t('web.settings.review.file.range')}</span>
              <select value={range} onChange={(event) => setRange(event.target.value as FileRange)} className="h-9 min-w-0 rounded-md border border-[color:var(--border-control)] bg-background px-2 text-label-sm text-foreground max-sm:h-11" data-review-file-range="">
                <option value="month">{name}</option>
                <option value="year">{t('web.settings.review.file.year', { month: name })}</option>
              </select>
            </label>
            <SecondaryButton onClick={() => void save()} aria-disabled={isSaving || undefined} className="gap-2 max-sm:min-h-11" data-review-file="">
              <Download aria-hidden="true" className="size-4" />
              {t(isSaving ? 'web.settings.review.file.saving' : 'web.settings.review.file.save')}
            </SecondaryButton>
          </div>
          {problem && <ProblemNotice problem={problem} inline />}
        </div>
      }
    >
      <SettingsTable
        name="review-numbers"
        caption={t('web.settings.review.numbers', { month: name })}
        columns={columns}
        snapshot={list.snapshot}
        rowKey={(r) => r.repositoryId}
        rowLabel={(r) => apart(r.fullName)}
        emptyText={rows.length > 0 ? t('web.settings.table.noMatch') : <ListEmpty icon={ChartColumn} title={t('web.settings.review.noNumbers', { month: name })} />}
        onLoadMore={list.more}
        onRetry={list.more}
      />
    </SettingsCard>
  )
}
