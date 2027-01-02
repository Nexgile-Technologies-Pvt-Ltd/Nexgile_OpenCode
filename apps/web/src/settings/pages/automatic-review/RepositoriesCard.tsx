/** The repositories with their settings (PRQ-2): when, how strict, for how much, and whether the check holds a merge back. Owners and admins change them. */
import { useMemo } from 'react'
import { useTranslation } from 'react-i18next'
import { FolderGit2 } from 'lucide-react'
import type { ReviewOverviewRepository, SpecsRepositoryProvider } from '@nexgile/platform-client'
import { formatDollars, formatNumber } from '../../../format'
import { SecondaryButton } from '../../../pages/page-parts'
import { apart } from '../../../shell/display'
import { hostNameKey } from '../../../shell/git-host-name'
import { ShellLink } from '../../../shell/ShellLink'
import { ProblemNotice } from '../../components/ProblemNotice'
import { SettingsCard } from '../../components/SettingsCard'
import { ListEmpty, ListSearch } from '../../components/SettingsList'
import { SettingsSwitch } from '../../components/SettingsSwitch'
import { SettingsTable, type SettingsColumn } from '../../components/SettingsTable'
import type { SettingsProblem } from '../../settings-errors'
import { LINK, RepositoryName, useLongList } from './parts'
import { missingKey, STRICTNESS_KEYS, whenWords } from './review-model'
import { useDrawnEachMinute } from '../../../shell/use-now'

export interface RepositoriesCardProps {
  repositories: readonly ReviewOverviewRepository[]
  /** Owners and admins; everybody else reads. */
  canEdit: boolean
  /** Settings, Git: where a connection gets its webhook and another token. */
  gitPath: string
  /** Repositories whose change is on its way. */
  busy: ReadonlySet<string>
  problem: SettingsProblem | null
  onPut(repository: ReviewOverviewRepository, change: { isOn?: boolean; holdsMerge?: boolean }): void
  onChange(repository: ReviewOverviewRepository): void
  onRules(repository: ReviewOverviewRepository): void
}

export function RepositoriesCard({ repositories, canEdit, gitPath, busy, problem, onPut, onChange, onRules }: RepositoriesCardProps) {
  useDrawnEachMinute()
  const { t, i18n } = useTranslation()
  const locale = i18n.language || 'en'
  const list = useLongList(repositories)
  const columns = useMemo<SettingsColumn<ReviewOverviewRepository>[]>(() => {
    const name = (r: ReviewOverviewRepository) => apart(r.fullName)
    const all: SettingsColumn<ReviewOverviewRepository>[] = [
      {
        key: 'repository',
        header: t('web.settings.review.column.repository'),
        className: 'align-top',
        cell: (r) => (
          <div className="flex min-w-0 flex-col items-start gap-1">
            <RepositoryName repository={r} />
            {r.proposed > 0 && <button type="button" className={`${LINK} text-start max-sm:min-h-11`} onClick={() => onRules(r)} data-review-proposed={r.proposed}>{t('web.settings.review.proposed', { count: r.proposed, number: formatNumber(r.proposed, { locale }) })}<span className="sr-only"> {t('web.settings.review.of', { name: name(r) })}</span></button>}
          </div>
        ),
      },
      {
        key: 'when',
        header: t('web.settings.review.column.when'),
        className: 'align-top',
        cell: (r) => {
          const { main, more } = whenWords(r.settings, locale, t)
          return (
            <span className="flex min-w-0 flex-col gap-0.5" data-review-when="">
              <span className={r.settings.isOn ? '' : 'text-secondary'}>{main}</span>
              {more.map((words) => <span key={words} className="text-secondary wrap-anywhere">{words}</span>)}
              {r.settings.isOn && <Begins repository={r} gitPath={canEdit ? gitPath : null} locale={locale} />}
              {/* what the columns say that have no room here */}
              {r.settings.isOn && <span className="text-secondary lg:hidden">{t(STRICTNESS_KEYS[r.settings.strictness].short)}</span>}
              {r.settings.isOn && r.settings.holdsMerge && <span className="text-secondary md:hidden">{t('web.settings.review.column.holds')}</span>}
              <span className="contents text-secondary md:hidden"><LimitCell repository={r} locale={locale} isNarrow /></span>
            </span>
          )
        },
      },
      { key: 'strict', header: t('web.settings.review.column.strict'), className: 'align-top', wideOnly: 'lg', cell: (r) => (r.settings.isOn ? t(STRICTNESS_KEYS[r.settings.strictness].short) : null) },
      { key: 'limit', header: t('web.settings.review.column.limit'), className: 'align-top tabular-nums', wideOnly: true, cell: (r) => <LimitCell repository={r} locale={locale} /> },
      {
        key: 'holds',
        header: t('web.settings.review.column.holds'),
        className: 'align-top',
        wideOnly: true,
        cell: (r) => {
          if (!canEdit) return r.settings.isOn ? <span data-review-holds={String(r.settings.holdsMerge)}>{t(r.settings.holdsMerge ? 'web.settings.review.yes' : 'web.settings.review.no')}</span> : null
          return <SettingsSwitch checked={r.settings.isOn && r.settings.holdsMerge} disabled={!r.settings.isOn} aria-disabled={busy.has(r.repositoryId) || undefined} aria-label={t('web.settings.review.holdsOf', { name: name(r) })} onChange={(event) => onPut(r, { holdsMerge: event.target.checked })} data-review-holds={String(r.settings.holdsMerge)} />
        },
      },
    ]
    if (!canEdit) return all
    return [
      ...all,
      {
        key: 'change',
        header: <span className="sr-only">{t('web.settings.review.column.change')}</span>,
        className: 'align-top text-end whitespace-nowrap',
        // one button in both states: it keeps the focus when the press that switched the review on is answered
        cell: (r) => {
          const isBusy = busy.has(r.repositoryId)
          const words = t(r.settings.isOn ? 'web.settings.review.change' : 'web.settings.review.switchOn')
          return <SecondaryButton aria-disabled={isBusy || undefined} aria-label={t('web.settings.review.buttonOf', { button: words, name: name(r) })} onClick={() => { if (!isBusy) { if (r.settings.isOn) onChange(r); else onPut(r, { isOn: true }) } }} className="max-sm:min-h-11" data-review-change={r.settings.isOn ? 'change' : 'on'}>{words}</SecondaryButton>
        },
      },
    ]
  }, [busy, canEdit, gitPath, locale, onChange, onPut, onRules, t])
  return (
    <SettingsCard
      id="review-repositories"
      icon={FolderGit2}
      title={t('web.settings.review.repositories')}
      subtitle={t(canEdit ? 'web.settings.review.repositoriesHint' : 'web.settings.review.repositoriesReader')}
      toolbar={repositories.length > 1 ? <ListSearch label={t('web.settings.review.search')} value={list.text} onChange={list.search} /> : undefined}
    >
      {problem && <ProblemNotice problem={problem} inline />}
      <SettingsTable
        name="review-repositories"
        caption={t('web.settings.review.repositoriesCaption')}
        columns={columns}
        snapshot={list.snapshot}
        rowKey={(r) => r.repositoryId}
        rowLabel={(r) => apart(r.fullName)}
        emptyText={repositories.length > 0 ? t('web.settings.table.noMatch') : <ListEmpty icon={FolderGit2} title={t('web.settings.review.noRepository')}>{t(canEdit ? 'web.settings.review.noRepositoryHint' : 'web.settings.review.noRepositoryReader')}</ListEmpty>}
        onLoadMore={list.more}
        onRetry={list.more}
      />
    </SettingsCard>
  )
}

/** Whether the code host tells of new commits or Nexgile looks for them, and what the connection may not do there. GitHub always tells, and its App has its rights. */
function Begins({ repository: { provider, start, missingRight }, gitPath, locale }: { repository: ReviewOverviewRepository; /** Null for whoever cannot change anything there. */ gitPath: string | null; locale: string }) {
  const { t } = useTranslation()
  const host = t(hostNameKey(provider as SpecsRepositoryProvider))
  const toGit = (words: string) => gitPath !== null && <> <ShellLink href={gitPath} className={`${LINK} max-sm:inline-flex max-sm:min-h-11 max-sm:items-center`}>{words}</ShellLink></>
  return (
    <>
      {start.everyMinutes !== null && (
        <span className="text-secondary wrap-anywhere" data-review-start={start.by}>
          {start.by === 'webhook' ? t('web.settings.review.start.webhook', { host }) : t('web.settings.review.start.look', { host, count: start.everyMinutes, number: formatNumber(start.everyMinutes, { locale }) })}
          {start.by === 'look' && toGit(t('web.settings.review.start.setUp'))}
        </span>
      )}
      {missingRight && (
        <span className="text-destructive wrap-anywhere" data-review-missing-right={missingRight.for}>
          {t(missingKey(missingRight), { host, right: missingRight.right })}
          {toGit(t('web.settings.review.missing.open'))}
        </span>
      )}
    </>
  )
}

/** The limit a month, how much of it is used, and which limit stopped the reviews. */
function LimitCell({ repository: { settings: s, spentMonthUsd, limitReached }, locale, isNarrow = false }: { repository: ReviewOverviewRepository; locale: string; /** Without the head of the column: the words say what it is. */ isNarrow?: boolean }) {
  const { t } = useTranslation()
  if (!s.isOn) return null
  const usd = (amount: number) => formatDollars(amount, { locale, short: true })
  return (
    <span className="flex min-w-0 flex-col gap-0.5">
      {(s.limitMonthUsd !== null || !isNarrow) && <span>{s.limitMonthUsd === null ? t('web.settings.review.limit.none') : isNarrow ? t('web.settings.review.limit.month', { amount: usd(s.limitMonthUsd) }) : usd(s.limitMonthUsd)}</span>}
      {s.limitDayUsd !== null && <span className="text-secondary">{t('web.settings.review.limit.day', { amount: usd(s.limitDayUsd) })}</span>}
      {(spentMonthUsd > 0 || s.limitMonthUsd !== null) && <span className="text-secondary">{t('web.settings.review.limit.used', { amount: formatDollars(spentMonthUsd, { locale }) })}</span>}
      {limitReached && <span className="font-medium text-destructive" data-review-limit={limitReached}>{t(limitReached === 'day' ? 'web.settings.review.limit.dayReached' : 'web.settings.review.limit.monthReached')}</span>}
    </span>
  )
}
