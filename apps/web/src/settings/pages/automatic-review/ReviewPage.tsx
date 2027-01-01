/**
 * `/o/<slug>/settings/automatic-review` (PRQ-2, docs/cloud/automatic-review.md), under Git: the numbers of the automatic review, the settings of each repository,
 * the rules of the team, and what a limit left out. Owners and admins change it; everybody else reads the numbers of the repositories in workspaces that they may
 * open, and whoever starts work decides about the proposed lines. The month and the repository of the rules stand in the address.
 */
import { lazy, Suspense, useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { ArrowLeft } from 'lucide-react'
import { memberAllows, type ReviewOverview, type ReviewOverviewRepository, type ReviewSettings } from '@nexgile/platform-client'
import { formatMonth, formatNumber } from '../../../format'
import { PullRequestGuide } from '../../../cloud/PullRequestGuide'
import { Notice } from '../../../pages/page-parts'
import { useSetFlag } from '../../../shell/flags'
import { useCurrentOrg } from '../../../shell/OrgRoute'
import { platform } from '../../../shell/platform'
import { ShellLink } from '../../../shell/ShellLink'
import { serverNow } from '../../../server-clock'
import { useChoicesInAddress } from '../../../specs/hooks/useInAddress'
import { LoadFailed } from '../../components/LoadFailed'
import { SettingsLoading } from '../../components/SettingsLoading'
import { SettingsColumn, SettingsPageHeading } from '../../components/SettingsPageHeading'
import { useLoaded } from '../../components/use-loaded'
import { usePeriodicRefresh } from '../../components/use-periodic-refresh'
import { settingsPath } from '../../registry'
import { reportSettingsProblem } from '../../settings-crash'
import type { SettingsProblem } from '../../settings-errors'
import { MissedCard } from './MissedCard'
import { NumbersCard, Sums } from './NumbersCard'
import { RepositoriesCard } from './RepositoriesCard'
import { monthAt, monthsSince, reviewSettingsProblem } from './review-model'
import { RulesCard } from './RulesCard'
import { SettingDialog } from './SettingDialog'

/** PRQ-9, behind a switch of its own. */
const Approvals = lazy(() => import('./Approvals'))

const NOTHING_CHOSEN = { month: '', repository: '' }
const MONTH = /^20\d\d-(?:0[1-9]|1[0-2])$/
/** Reviews go on while the page is open. */
const REREAD_MS = 60_000
/** Reviews that are made up begin in the background. */
const MADE_UP_REREADS_MS = [3_000, 12_000]

export default function ReviewPage() {
  const { t } = useTranslation()
  const org = useCurrentOrg()
  const { orgId } = org
  const [chosen, choose] = useChoicesInAddress(NOTHING_CHOSEN)
  const now = monthAt(serverNow())
  const month = MONTH.test(chosen.month) && chosen.month <= now ? chosen.month : now
  const { state, reload, refresh, set } = useLoaded<ReviewOverview>(`review:${orgId}:${month}`, () => platform.call('reviews.overview', { params: { orgId }, query: { month } }))
  // while another month is read, the settings stay where they are
  const last = useRef<ReviewOverview | null>(null)
  if (state.status === 'ready') last.current = state.data
  const shown = last.current
  const canEdit = memberAllows(org, 'git.installation.manage')
  const canDecide = memberAllows(org, 'workspace.create')
  const approvesByRule = useSetFlag('cloud.auto_approve', orgId)
  const [busy, setBusy] = useState<ReadonlySet<string>>(new Set())
  const running = useRef(new Set<string>())
  const [problem, setProblem] = useState<SettingsProblem | null>(null)
  const [changing, setChanging] = useState<ReviewOverviewRepository | null>(null)
  const [madeUp, setMadeUp] = useState<number | null>(null)
  usePeriodicRefresh(() => { if (state.status === 'ready' && !changing && running.current.size === 0) refresh() }, REREAD_MS)

  const latest = useRef(state)
  latest.current = state
  const take = useCallback((saved: ReviewSettings) => {
    const { current } = latest
    if (current.status !== 'ready') return
    set({ ...current.data, repositories: current.data.repositories.map((r) => (r.repositoryId === saved.repositoryId ? { ...r, settings: saved } : r)) })
    // which limit is reached now, and what can be made up
    refresh()
  }, [refresh, set])

  const put = useCallback((repository: ReviewOverviewRepository, change: { isOn?: boolean; holdsMerge?: boolean }) => {
    const { repositoryId, settings } = repository
    if (running.current.has(repositoryId)) return
    running.current.add(repositoryId)
    setBusy(new Set(running.current))
    setProblem(null)
    platform.call('reviews.repositories.update', { params: { orgId, repositoryId }, body: { isOn: change.isOn ?? settings.isOn, ...(change.holdsMerge === undefined ? {} : { holdsMerge: change.holdsMerge }), version: settings.version } }).then(take, (error: unknown) => {
      const found = reviewSettingsProblem(error)
      if (found.key.startsWith('web.common.unexpected')) reportSettingsProblem(error, 'automatic-review')
      setProblem(found.reason === 'changed_meanwhile' ? { key: 'web.settings.review.refused.changedInList' } : found)
      refresh()
    }).finally(() => {
      running.current.delete(repositoryId)
      setBusy(new Set(running.current))
    })
  }, [orgId, refresh, take])

  const readNow = async (repositoryId: string): Promise<ReviewSettings | null> => {
    const overview = await platform.call('reviews.overview', { params: { orgId }, query: { month } })
    set(overview)
    return overview.repositories.find((r) => r.repositoryId === repositoryId)?.settings ?? null
  }
  const rulesPlace = useRef<HTMLDivElement>(null)
  const [rulesAsked, setRulesAsked] = useState(0)
  const showRules = useCallback((repository: ReviewOverviewRepository) => {
    choose((c) => ({ ...c, repository: repository.repositoryId }))
    setRulesAsked((n) => n + 1)
  }, [choose])
  useEffect(() => {
    if (rulesAsked > 0) rulesPlace.current?.focus()
  }, [rulesAsked])

  // the rules of a repository that nobody turned on hold for nothing, but somebody may write them first
  const withRules = useMemo(() => {
    const on = (shown?.repositories ?? []).filter((r) => r.settings.isOn)
    const asked = shown?.repositories.find((r) => r.repositoryId === chosen.repository)
    return asked && !asked.settings.isOn ? [asked, ...on] : on
  }, [chosen.repository, shown])
  const rulesOf = withRules.find((r) => r.repositoryId === chosen.repository) ?? withRules.find((r) => r.proposed > 0) ?? withRules[0]
  const months = monthsSince(shown?.since ?? null, now, month)
  const rules = rulesOf && (
    <div ref={rulesPlace} tabIndex={-1} className="min-w-0 scroll-mt-4 outline-none">
      <RulesCard key={rulesOf.repositoryId} orgId={orgId} repository={rulesOf} choices={withRules} canDecide={canDecide} onChoose={(repository) => choose((c) => ({ ...c, repository }))} onDecided={refresh} />
    </div>
  )

  return (
    <SettingsColumn>
      <div className="flex flex-col items-start gap-3">
        <ShellLink href={settingsPath(org.slug, 'git')} aria-label={t('web.settings.review.back')} className="inline-flex items-center gap-1.5 text-label-sm text-secondary no-underline hover:text-foreground max-sm:min-h-11 max-sm:min-w-11" data-review-back="">
          <ArrowLeft aria-hidden="true" className="size-4 shrink-0 rtl:rotate-180" />{t('web.settings.git.title')}
        </ShellLink>
        <div className="flex w-full min-w-0 flex-wrap items-end justify-between gap-3">
          <SettingsPageHeading title={t('web.settings.review.title')}>{t('web.settings.review.description')}</SettingsPageHeading>
          {shown && months.length > 1 && (
            <label className="flex items-center gap-2 text-label-sm">
              <span className="font-medium">{t('web.settings.review.month')}</span>
              <select value={month} onChange={(event) => choose((c) => ({ ...c, month: event.target.value === now ? '' : event.target.value }))} className="h-9 min-w-0 rounded-md border border-[color:var(--border-control)] bg-background px-2 text-label-sm text-foreground max-sm:h-11" data-review-month="">
                {months.map((m) => <option key={m} value={m}>{formatMonth(m)}</option>)}
              </select>
            </label>
          )}
        </div>
        <PullRequestGuide part="review" />
      </div>

      {state.status === 'error' && <LoadFailed error={state.error} onRetry={reload} name="review" />}
      {state.status === 'loading' && <SettingsLoading />}
      {state.status === 'ready' && <Sums repositories={state.data.repositories} month={state.data.month} isNow={state.data.month === now} />}
      {madeUp !== null && <Notice tone="info"><span data-review-made-up={madeUp}>{madeUp > 0 ? t('web.settings.review.missed.queued', { count: madeUp, number: formatNumber(madeUp) }) : t('web.settings.review.missed.nothing')}</span></Notice>}
      {shown?.problem && (
        <Notice tone="info">
          <span data-review-hidden={shown.problem}>{t(shown.problem === 'not_linked' ? 'web.settings.review.hidden.notLinked' : 'web.settings.review.hidden.away')}</span>
          {shown.problem === 'not_linked' && <> <ShellLink href="/account/git-accounts" className="font-medium underline">{t('web.settings.review.hidden.link')}</ShellLink></>}
        </Notice>
      )}
      {shown && shown.missed.length > 0 && (
        <MissedCard
          orgId={orgId}
          missed={shown.missed}
          more={shown.missedMore}
          repositories={shown.repositories}
          onQueued={(count) => {
            setMadeUp(count)
            for (const ms of MADE_UP_REREADS_MS) setTimeout(() => { if (latest.current.status === 'ready') refresh() }, ms)
          }}
        />
      )}
      {shown && (
        <>
          <RepositoriesCard repositories={shown.repositories} canEdit={canEdit} gitPath={settingsPath(org.slug, 'git')} busy={busy} problem={problem} onPut={put} onChange={setChanging} onRules={showRules} />
          {!approvesByRule ? rules : (
            <div className="grid min-w-0 items-start gap-6 xl:grid-cols-2">
              {rules}
              <Suspense fallback={<SettingsLoading />}><Approvals orgId={orgId} repositories={shown.repositories} /></Suspense>
            </div>
          )}
        </>
      )}
      {state.status === 'ready' && <NumbersCard key={state.data.month} orgId={orgId} slug={org.slug} repositories={state.data.repositories} month={state.data.month} />}
      {changing && shown && (
        <SettingDialog
          orgId={orgId}
          repository={changing}
          usualPrUsd={shown.usualPrUsd}
          readNow={() => readNow(changing.repositoryId)}
          onSaved={(saved) => { setChanging(null); take(saved) }}
          onClose={() => setChanging(null)}
        />
      )}
    </SettingsColumn>
  )
}
