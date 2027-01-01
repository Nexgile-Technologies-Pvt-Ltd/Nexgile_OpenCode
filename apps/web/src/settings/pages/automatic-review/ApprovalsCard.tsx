/** The rules that approve small pull requests, and the lock above them (PRQ-9). Owners and admins change the rules, an owner opens the lock, everybody else reads. */
import { useMemo } from 'react'
import { useTranslation } from 'react-i18next'
import { ListChecks } from 'lucide-react'
import { APPROVAL_WATCH_DAYS, type ApprovalRule, type ApprovalsOverview } from '@nexgile/platform-client'
import { PullRequestGuide } from '../../../cloud/PullRequestGuide'
import { formatNumber } from '../../../format'
import { PrimaryButton, SecondaryButton } from '../../../pages/page-parts'
import { apart } from '../../../shell/display'
import { SettingsCard } from '../../components/SettingsCard'
import { ListEmpty, ListSearch } from '../../components/SettingsList'
import { SettingsTable, type SettingsColumn } from '../../components/SettingsTable'
import { formatShortDateTime } from '../../format'
import { countWords, hasApproved, ruleLine, ruleState, ruleText, type RuleTone } from './approval-model'
import { useLongList } from './parts'
import { nameOfRepository } from './review-model'

const TONES: Readonly<Record<RuleTone, string>> = {
  watches: 'bg-info-tint text-info',
  ready: 'bg-accent-tint text-accent',
  approves: 'bg-success-tint text-success',
  off: 'bg-sunken text-secondary',
}
/** So many rules are searched by looking at them. */
const FEW = 5

export interface ApprovalsCardProps {
  overview: ApprovalsOverview
  /** Whether a repository is there whose pull requests are reviewed: only then can a rule be made. */
  canAdd: boolean
  onLock(isOpen: boolean): void
  onAdd(): void
  onChange(rule: ApprovalRule): void
}

export function ApprovalsCard({ overview: { lock, may, rules }, canAdd, onLock, onAdd, onChange }: ApprovalsCardProps) {
  const { t, i18n } = useTranslation()
  const locale = i18n.language || 'en'
  const rows = useMemo(() => rules.map((rule) => ({ ...rule, fullName: rule.repository.fullName })), [rules])
  const list = useLongList(rows)
  const isWould = !hasApproved(rules)
  const nameOf = useMemo(() => (r: ApprovalRule) => t('web.settings.review.approvals.ruleOf', { name: apart(r.repository.fullName), rule: ruleText(r, locale, t) }), [locale, t])
  const columns = useMemo<SettingsColumn<ApprovalRule>[]>(() => {
    const all: SettingsColumn<ApprovalRule>[] = [
      { key: 'rule', header: t('web.settings.review.approvals.column.rule'), className: 'align-top', cell: (r) => <RuleCell rule={r} locale={locale} /> },
      { key: 'state', header: t('web.settings.review.approvals.column.state'), className: 'align-top', cell: (r) => <StateBadge rule={r} locale={locale} /> },
      { key: 'came', header: t(isWould ? 'web.settings.review.approvals.column.would' : 'web.settings.review.approvals.column.came'), className: 'align-top', wideOnly: true, cell: (r) => <CameCell rule={r} isUnderWould={isWould} locale={locale} /> },
    ]
    if (!may.changeRules) return all
    return [
      ...all,
      {
        key: 'change',
        header: <span className="sr-only">{t('web.settings.review.approvals.column.change')}</span>,
        className: 'align-top text-end whitespace-nowrap',
        cell: (r) => <SecondaryButton aria-label={t('web.settings.review.buttonOf', { button: t('web.settings.review.approvals.change'), name: nameOf(r) })} onClick={() => onChange(r)} className="max-sm:min-h-11" data-approval-change={r.id}>{t('web.settings.review.approvals.change')}</SecondaryButton>,
      },
    ]
  }, [isWould, locale, may.changeRules, nameOf, onChange, t])
  const { changedBy, changedAt, isOpen } = lock
  const turned = changedBy && changedAt && t(isOpen ? 'web.settings.review.approvals.openedBy' : 'web.settings.review.approvals.closedBy', { name: apart(changedBy.name), at: formatShortDateTime(changedAt, locale) ?? '' })
  const mayAdd = may.changeRules && canAdd
  const canTurn = isOpen ? may.closeLock : may.openLock
  return (
    <SettingsCard
      id="review-approvals"
      icon={ListChecks}
      title={t('web.settings.review.approvals.title')}
      subtitle={<>{t('web.settings.review.approvals.hint', { days: formatNumber(APPROVAL_WATCH_DAYS, { locale }) })}{turned && <> <span data-approvals-turned="">{turned}</span></>}</>}
      toolbar={
        <div className="flex min-w-0 flex-wrap items-center gap-2 lg:justify-end">
          <span className={`max-w-full rounded-full px-2.5 py-0.5 text-label-sm font-medium wrap-anywhere ${isOpen ? 'bg-info-tint text-info' : 'bg-destructive-tint text-destructive'}`} data-approvals-lock={isOpen ? 'open' : 'closed'}>{t(isOpen ? 'web.settings.review.approvals.open' : 'web.settings.review.approvals.locked')}</span>
          {rules.length > FEW && <ListSearch label={t('web.settings.review.search')} value={list.text} onChange={list.search} />}
        </div>
      }
      footer={
        mayAdd || canTurn ? (
          <div className="flex min-w-0 flex-wrap items-center gap-2">
            {mayAdd && <PrimaryButton onClick={onAdd} className="max-sm:min-h-11" data-approval-add="">{t('web.settings.review.approvals.add')}</PrimaryButton>}
            {canTurn && <SecondaryButton onClick={() => onLock(!isOpen)} className="max-sm:min-h-11" data-approvals-turn={isOpen ? 'close' : 'open'}>{t(isOpen ? 'web.settings.review.approvals.lock.close' : 'web.settings.review.approvals.lock.open')}</SecondaryButton>}
          </div>
        ) : undefined
      }
    >
      <SettingsTable
        name="review-approvals"
        caption={t('web.settings.review.approvals.title')}
        columns={columns}
        snapshot={list.snapshot}
        rowKey={(r) => r.id}
        rowLabel={nameOf}
        emptyText={rules.length > 0 ? t('web.settings.table.noMatch') : <ListEmpty icon={ListChecks} title={t('web.settings.review.approvals.none')}>{t(may.changeRules && !canAdd ? 'web.settings.review.approvals.noneNoReview' : 'web.settings.review.approvals.noneHint')}</ListEmpty>}
        onLoadMore={list.more}
        onRetry={list.more}
      />
      <PullRequestGuide part="approvals" />
    </SettingsCard>
  )
}

/** "Only `docs/**`, up to 50 lines, checks green". `isWhole`: with every file that it names. */
export function RuleWords({ rule, locale, isWhole = false }: { rule: Pick<ApprovalRule, 'paths' | 'maxLines'>; locale: string; isWhole?: boolean }) {
  const { t } = useTranslation()
  const { before, paths, after } = ruleLine(rule, locale, t, isWhole ? rule.paths.length : undefined)
  return (
    <span className="wrap-anywhere">
      {before}
      {paths.map((path, i) => <span key={`${i}:${path}`}>{i > 0 && ', '}<code className="font-mono text-caption">{path}</code></span>)}
      {after}
    </span>
  )
}

function RuleCell({ rule, locale }: { rule: ApprovalRule; locale: string }) {
  const { t } = useTranslation()
  return (
    <span className="flex min-w-0 flex-col gap-0.5" data-approval-rule={rule.id} data-state={rule.state}>
      <RuleWords rule={rule} locale={locale} />
      <span className="text-secondary wrap-anywhere" title={rule.repository.fullName}>{apart(nameOfRepository(rule.repository.fullName))}</span>
      {!rule.repository.isReviewed && <span className="text-info">{t('web.settings.review.approvals.notReviewed')}</span>}
      {/* what the column says that has no room here */}
      <span className="contents md:hidden"><CameCell rule={rule} isUnderWould={false} locale={locale} /></span>
    </span>
  )
}

export function StateBadge({ rule, locale }: { rule: ApprovalRule; locale: string }) {
  const { t } = useTranslation()
  const { tone, words } = ruleState(rule, locale, t)
  return <span className={`inline-block whitespace-nowrap rounded-full px-2.5 py-0.5 text-label-sm font-medium ${TONES[tone]}`} data-approval-state={tone}>{words}</span>
}

function CameCell({ rule, isUnderWould, locale }: { rule: ApprovalRule; isUnderWould: boolean; locale: string }) {
  const { t } = useTranslation()
  const { main, differed } = countWords(rule, isUnderWould, locale, t)
  return (
    <span className="flex min-w-0 flex-col gap-0.5" data-approval-came="">
      <span>{main}</span>
      {differed && <span className="text-info" data-approval-differed={rule.counts.differed}>{differed}</span>}
      {rule.ownPullRequests > 0 && <span className="text-secondary" data-approval-own={rule.ownPullRequests}>{t('web.settings.review.approvals.own', { count: rule.ownPullRequests, number: formatNumber(rule.ownPullRequests, { locale }) })}</span>}
    </span>
  )
}
