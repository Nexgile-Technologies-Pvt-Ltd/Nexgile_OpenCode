/**
 * Approving small pull requests by a rule, on the page of the automatic review (PRQ-9, docs/cloud/approval-rules.md): the card of the rules and of the lock, and the
 * record of what they did. Loaded only where the switch `cloud.auto_approve` is on. The view and the pull request that a link asks for stand in the address.
 */
import { useCallback, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { APPROVAL_RECORDS_PAGE, APPROVAL_VIEWS, APPROVAL_WATCH_DAYS, type ApprovalRecord, type ApprovalRule, type ApprovalsOverview, type ApprovalView, type ReviewOverviewRepository, type SpecsRepositoryProvider } from '@nexgile/platform-client'
import { formatNumber } from '../../../format'
import { hostNameKey } from '../../../shell/git-host-name'
import { platform } from '../../../shell/platform'
import { useChoicesInAddress } from '../../../specs/hooks/useInAddress'
import { ConfirmDialog } from '../../components/ConfirmDialog'
import { LoadFailed } from '../../components/LoadFailed'
import type { PageAnswer } from '../../components/paged-list'
import { SettingsLoading } from '../../components/SettingsLoading'
import { useLoaded } from '../../components/use-loaded'
import { usePagedList, useSaidBeside } from '../../components/use-paged-list'
import { usePeriodicRefresh } from '../../components/use-periodic-refresh'
import { useSettled } from '../../components/use-settled'
import { reportSettingsProblem } from '../../settings-crash'
import type { SettingsProblem } from '../../settings-errors'
import { ApprovalRecordDialog } from './ApprovalRecordDialog'
import { ApprovalRecordsCard } from './ApprovalRecordsCard'
import { ApprovalRuleDialog } from './ApprovalRuleDialog'
import { ApprovalsCard } from './ApprovalsCard'
import { approvalProblem, askedRecord, requestWords, ruleText } from './approval-model'

const REREAD_MS = 60_000
/** What a change queues at the code host is done some seconds later. */
const AFTER_CHANGE_MS = [4_000, 15_000]
const SEARCH_AFTER_MS = 300
const NOTHING_CHOSEN = { approval: '', records: 'fits' as string }
const ALLOWED = { records: APPROVAL_VIEWS as readonly string[] }

type Open =
  | { is: 'lock'; isOpen: boolean }
  | { is: 'rule'; rule: ApprovalRule | null }
  | { is: 'delete'; rule: ApprovalRule }
  | { is: 'record' | 'takeBack'; record: ApprovalRecord }
type Records = PageAnswer<ApprovalRecord> & { total: number }

/** The same, told once where it is an error of ours. */
function describe(error: unknown): SettingsProblem {
  const problem = approvalProblem(error)
  if (problem.key.startsWith('web.common.unexpected')) reportSettingsProblem(error, 'automatic-review')
  return problem.reason === 'changed_meanwhile' ? { key: 'web.settings.review.approvals.refused.changedDelete' } : problem
}

export default function Approvals({ orgId, repositories }: { orgId: string; repositories: readonly ReviewOverviewRepository[] }) {
  const { t, i18n } = useTranslation()
  const locale = i18n.language || 'en'
  const { state, reload, refresh, set } = useLoaded<ApprovalsOverview>(`review-approvals:${orgId}`, () => platform.call('reviews.approvals.overview', { params: { orgId } }))
  const [chosen, choose] = useChoicesInAddress(NOTHING_CHOSEN, ALLOWED)
  const view = chosen.records as ApprovalView
  const asked = askedRecord(chosen.approval)
  const [search, setSearch] = useState('')
  const wanted = useSettled(search.trim(), SEARCH_AFTER_MS)
  const query = { view, limit: APPROVAL_RECORDS_PAGE, ...(asked ?? (wanted === '' ? {} : { query: wanted })) }
  const [snapshot, list] = usePagedList<ApprovalRecord, Records>(
    `review-approval-records:${orgId}:${JSON.stringify(query)}`,
    async (cursor) => {
      const { records, nextCursor, total } = await platform.call('reviews.approvals.records', { params: { orgId }, query: { ...query, ...(cursor === undefined ? {} : { cursor }) } })
      return { items: records, nextCursor, total }
    },
    { keyOf: (r) => r.id, quiet: true },
  )
  const beside = useSaidBeside(snapshot)
  const [open, setOpen] = useState<Open | null>(null)
  const isOpen = useRef(false)
  isOpen.current = open !== null
  const rereadAll = useCallback(() => {
    refresh()
    void list.refresh()
  }, [list, refresh])
  const latest = useRef(rereadAll)
  latest.current = rereadAll
  usePeriodicRefresh(() => { if (!isOpen.current) latest.current() }, REREAD_MS)
  const close = useCallback(() => setOpen(null), [])
  const changed = () => {
    setOpen(null)
    latest.current()
    for (const ms of AFTER_CHANGE_MS) setTimeout(() => latest.current(), ms)
  }

  if (state.status === 'loading') return <div className="min-w-0 xl:first:col-span-2" data-approvals-loading=""><SettingsLoading /></div>
  if (state.status === 'error') return <div className="min-w-0 xl:first:col-span-2"><LoadFailed error={state.error} onRetry={reload} name="review-approvals" /></div>
  const { data: overview } = state
  const reviewed = repositories.filter((r) => r.settings.isOn)
  const days = formatNumber(APPROVAL_WATCH_DAYS, { locale })
  const readNow = async (ruleId: string): Promise<ApprovalRule | null> => {
    const now = await platform.call('reviews.approvals.overview', { params: { orgId } })
    set(now)
    return now.rules.find((r) => r.id === ruleId) ?? null
  }
  const only = asked && t('web.settings.review.approvals.record.of', { number: `#${asked.number}`, name: repositories.find((r) => r.repositoryId === asked.repositoryId)?.fullName.split('/').at(-1) ?? '' })
  const hasRecords = overview.records > 0 || overview.rules.length > 0 || asked !== null || snapshot.items.length > 0
  return (
    <>
      <div className="min-w-0 xl:first:col-span-2">
        <ApprovalsCard
          overview={overview}
          canAdd={reviewed.length > 0}
          onLock={(next) => setOpen({ is: 'lock', isOpen: next })}
          onAdd={() => setOpen({ is: 'rule', rule: null })}
          onChange={(rule) => setOpen({ is: 'rule', rule })}
        />
      </div>
      {hasRecords && (
        <div className="min-w-0 xl:col-span-2">
          <ApprovalRecordsCard
            snapshot={snapshot}
            total={beside?.total ?? null}
            view={view}
            search={search}
            only={only}
            onView={(records) => choose((c) => ({ ...c, records }))}
            onSearch={setSearch}
            onAll={() => choose((c) => ({ ...c, approval: '' }))}
            onMore={() => void list.loadMore()}
            onRetry={() => void (snapshot.items.length === 0 ? list.load() : list.loadMore())}
            onDetails={(record) => setOpen({ is: 'record', record })}
          />
        </div>
      )}
      {open?.is === 'lock' && (
        <ConfirmDialog
          name="review-approvals-lock"
          danger={!open.isOpen}
          title={t(open.isOpen ? 'web.settings.review.approvals.lock.openTitle' : 'web.settings.review.approvals.lock.closeTitle')}
          description={<p>{t(open.isOpen ? 'web.settings.review.approvals.lock.openText' : 'web.settings.review.approvals.lock.closeText', { days })}</p>}
          confirmLabel={t(open.isOpen ? 'web.settings.review.approvals.lock.open' : 'web.settings.review.approvals.lock.close')}
          busyLabel={t(open.isOpen ? 'web.settings.review.approvals.lock.opening' : 'web.settings.review.approvals.lock.closing')}
          describe={describe}
          onClose={close}
          onConfirm={async () => {
            await platform.call('reviews.approvals.lock', { params: { orgId }, body: { isOpen: open.isOpen } })
            changed()
          }}
        />
      )}
      {open?.is === 'rule' && (
        <ApprovalRuleDialog key={open.rule?.id ?? 'new'} orgId={orgId} rule={open.rule} repositories={reviewed} readNow={readNow} onSaved={changed} onDelete={(rule) => setOpen({ is: 'delete', rule })} onClose={close} />
      )}
      {open?.is === 'delete' && (
        <ConfirmDialog
          name="review-approval-delete"
          danger
          title={t('web.settings.review.approvals.delete.title')}
          description={<><p className="wrap-anywhere">{t('web.settings.review.approvals.ruleOf', { name: open.rule.repository.fullName, rule: ruleText(open.rule, locale, t) })}</p><p>{t('web.settings.review.approvals.delete.text')}</p></>}
          confirmLabel={t('web.settings.review.approvals.delete.button')}
          busyLabel={t('web.settings.review.approvals.delete.busy')}
          describe={describe}
          onClose={close}
          onConfirm={async () => {
            await platform.call('reviews.approvals.rules.delete', { params: { orgId, ruleId: open.rule.id }, query: { version: open.rule.version } })
            changed()
          }}
        />
      )}
      {open?.is === 'record' && <ApprovalRecordDialog record={open.record} onTakeBack={() => setOpen({ is: 'takeBack', record: open.record })} onClose={close} />}
      {open?.is === 'takeBack' && (
        <ConfirmDialog
          name="review-approval-take-back"
          danger
          title={t('web.settings.review.approvals.record.takeBackTitle')}
          description={<><p className="wrap-anywhere">{requestWords(open.record, t)}</p><p>{t('web.settings.review.approvals.record.takeBackText', { host: t(hostNameKey(open.record.repository.provider as SpecsRepositoryProvider)) })}</p></>}
          confirmLabel={t('web.settings.review.approvals.record.takeBack')}
          busyLabel={t('web.settings.review.approvals.record.takeBackBusy')}
          describe={describe}
          onClose={close}
          onConfirm={async () => {
            await platform.call('reviews.approvals.takeBack', { params: { orgId, approvalId: open.record.id } })
            changed()
          }}
        />
      )}
    </>
  )
}
