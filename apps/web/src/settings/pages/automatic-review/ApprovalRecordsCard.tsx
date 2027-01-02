/**
 * What the rules did (PRQ-9): one entry for each commit that a rule looked at, with the reason in words. It can be searched, and an approval that stands can be
 * taken back. The page is read from the platform 50 entries at a time.
 */
import { useCallback, useMemo } from 'react'
import { useTranslation } from 'react-i18next'
import { ScrollText } from 'lucide-react'
import { APPROVAL_VIEWS, type ApprovalRecord, type ApprovalState, type ApprovalView, type SpecsRepositoryProvider } from '@nexgile/platform-client'
import { formatNumber, formatRelative } from '../../../format'
import { SecondaryButton } from '../../../pages/page-parts'
import { apart } from '../../../shell/display'
import { hostNameKey } from '../../../shell/git-host-name'
import type { PagedListSnapshot } from '../../components/paged-list'
import { SettingsCard } from '../../components/SettingsCard'
import { ListEmpty, ListSearch } from '../../components/SettingsList'
import { SettingsTable, type SettingsColumn } from '../../components/SettingsTable'
import { formatShortDateTime } from '../../format'
import { decidedWords, requestWords, STATE_KEYS, whyWords } from './approval-model'
import { LINK } from './parts'
import { useDrawnEachMinute } from '../../../shell/use-now'

const TONES: Readonly<Record<ApprovalState, string>> = {
  waits: 'bg-sunken text-secondary', no: 'bg-sunken text-secondary', would: 'bg-info-tint text-info', approving: 'bg-success-tint text-success', approved: 'bg-success-tint text-success',
  refused: 'bg-destructive-tint text-destructive', taking: 'bg-sunken text-secondary', withdrawn: 'bg-sunken text-secondary',
}
const VIEW_KEYS: Readonly<Record<ApprovalView, { name: string; empty: string }>> = {
  fits: { name: 'web.settings.review.approvals.records.view.fits', empty: 'web.settings.review.approvals.records.empty' },
  approved: { name: 'web.settings.review.approvals.records.view.approved', empty: 'web.settings.review.approvals.records.emptyApproved' },
  withdrawn: { name: 'web.settings.review.approvals.records.view.withdrawn', empty: 'web.settings.review.approvals.records.emptyWithdrawn' },
  left_out: { name: 'web.settings.review.approvals.records.view.left_out', empty: 'web.settings.review.approvals.records.emptyLeftOut' },
}

export interface ApprovalRecordsCardProps {
  snapshot: PagedListSnapshot<ApprovalRecord>
  /** Of this view and search, on the platform. Null while the first answer is on its way. */
  total: number | null
  view: ApprovalView
  search: string
  /** The one pull request that a link asked for. */
  only: string | null
  onView(view: ApprovalView): void
  onSearch(text: string): void
  onAll(): void
  onMore(): void
  onRetry(): void
  onDetails(record: ApprovalRecord): void
}

export function ApprovalRecordsCard({ snapshot, total, view, search, only, onView, onSearch, onAll, onMore, onRetry, onDetails }: ApprovalRecordsCardProps) {
  useDrawnEachMinute()
  const { t, i18n } = useTranslation()
  const locale = i18n.language || 'en'
  const nameOf = useCallback((r: ApprovalRecord) => requestWords(r, t), [t])
  const columns = useMemo<SettingsColumn<ApprovalRecord>[]>(() => [
    {
      key: 'request',
      header: t('web.settings.review.approvals.records.column.request'),
      className: 'align-top',
      cell: (r) => (
        <span className="flex min-w-0 flex-col items-start gap-0.5" data-approval-record={r.id} data-state={r.state} data-why={r.why ?? undefined}>
          <button type="button" className={`${LINK} text-start wrap-anywhere max-sm:min-h-11`} onClick={() => onDetails(r)} data-approval-open="">{r.title === null || r.title.trim() === '' ? t('web.settings.review.approvals.record.noTitle') : apart(r.title)}</button>
          <span className="text-secondary wrap-anywhere">{nameOf(r)}</span>
          <span className="contents md:hidden"><What record={r} locale={locale} /></span>
        </span>
      ),
    },
    { key: 'what', header: t('web.settings.review.approvals.records.column.what'), className: 'align-top', wideOnly: true, cell: (r) => <What record={r} locale={locale} /> },
    { key: 'people', header: t('web.settings.review.approvals.records.column.people'), className: 'align-top', wideOnly: 'lg', cell: (r) => <span className="text-secondary">{decidedWords(r, t)}</span> },
    { key: 'when', header: t('web.settings.review.approvals.records.column.when'), className: 'align-top whitespace-nowrap', wideOnly: 'lg', cell: (r) => <time dateTime={r.createdAt} title={formatShortDateTime(r.createdAt, locale) ?? undefined} className="text-secondary">{formatRelative(r.createdAt, undefined, { locale })}</time> },
  ], [locale, nameOf, onDetails, t])
  return (
    <SettingsCard
      id="review-approval-records"
      icon={ScrollText}
      title={t('web.settings.review.approvals.records.title')}
      subtitle={t('web.settings.review.approvals.records.hint')}
      toolbar={
        <div className="flex min-w-0 flex-wrap items-center gap-2 lg:justify-end">
          <label className="flex min-w-0 items-center gap-2 text-label-sm max-sm:basis-full">
            <span className="font-medium">{t('web.settings.review.approvals.records.view')}</span>
            <select value={view} onChange={(event) => onView(event.target.value as ApprovalView)} className="h-9 min-w-0 rounded-md border border-[color:var(--border-control)] bg-background px-2 text-label-sm text-foreground max-sm:h-11 max-sm:flex-1" data-approval-view="">
              {APPROVAL_VIEWS.map((v) => <option key={v} value={v}>{t(VIEW_KEYS[v].name)}</option>)}
            </select>
          </label>
          {only === null && <ListSearch label={t('web.settings.review.approvals.records.search')} value={search} onChange={onSearch} />}
        </div>
      }
    >
      <div className="flex min-w-0 flex-wrap items-center justify-between gap-x-4 gap-y-2 text-label-sm">
        {only !== null && (
          <span className="flex min-w-0 flex-wrap items-center gap-2" data-approval-only="">
            <span className="wrap-anywhere">{t('web.settings.review.approvals.records.only', { name: only })}</span>
            <SecondaryButton onClick={onAll} className="max-sm:min-h-11" data-approval-all="">{t('web.settings.review.approvals.records.all')}</SecondaryButton>
          </span>
        )}
        <span role="status" className="text-secondary tabular-nums" data-approval-total={total ?? undefined}>{total !== null && total > 0 ? t('web.settings.review.approvals.records.count', { count: total, number: formatNumber(total, { locale }) }) : ''}</span>
      </div>
      <SettingsTable
        name="review-approval-records"
        caption={t('web.settings.review.approvals.records.title')}
        columns={columns}
        snapshot={snapshot}
        rowKey={(r) => r.id}
        rowLabel={nameOf}
        emptyText={search.trim() !== '' && only === null ? t('web.settings.table.noMatch') : <ListEmpty icon={ScrollText} title={t(VIEW_KEYS[view].empty)} />}
        onLoadMore={onMore}
        onRetry={onRetry}
      />
    </SettingsCard>
  )
}

export function RecordState({ state }: { state: ApprovalState }) {
  const { t } = useTranslation()
  return <span className={`inline-block w-fit rounded-full px-2.5 py-0.5 text-label-sm font-medium ${TONES[state]}`} data-approval-record-state={state}>{t(STATE_KEYS[state])}</span>
}

function What({ record: r, locale }: { record: ApprovalRecord; locale: string }) {
  const { t } = useTranslation()
  const why = whyWords(r, t(hostNameKey(r.repository.provider as SpecsRepositoryProvider)), locale, t)
  return (
    <span className="flex min-w-0 flex-col items-start gap-0.5">
      <RecordState state={r.state} />
      {why && <span className="text-secondary wrap-anywhere" data-approval-why="">{why}</span>}
    </span>
  )
}
