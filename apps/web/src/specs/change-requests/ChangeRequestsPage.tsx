/**
 * The project's change requests, `/o/:orgSlug/specs/:projectKey/changes` (SCP-3): what was asked for after the scope was
 * agreed, the newest first, with its state, its cost and its decision; below them what they came to by quarter, and the
 * urgent fixes, which changed something without a request (IMP-5).
 *
 * Every role reads them and downloads them as CSV. Editors write one; project Admins and Owners set whether a frozen
 * version needs one, and who decides.
 */
import { useCallback, useEffect, useId, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import type { ChangeRequestList, ChangeRequestQuarter, ChangeRequestSummary, ChangeRequestUrgentFix, SpecProjectDetail } from '@nexgile/platform-client'
import { Download, GitPullRequestArrow, Plus, Settings } from 'lucide-react'
import { formatDate, formatNumber } from '../../format'
import { PRIMARY_BUTTON_CLASS, SecondaryButton } from '../../pages/page-parts'
import { saveBlobAs } from '../../settings/audit-export'
import { useFlag } from '../../shell/flags'
import { nameProps } from '../../shell/display'
import type { CurrentOrg } from '../../shell/OrgRoute'
import { platform } from '../../shell/platform'
import { useTypedSearch } from '../../shell/use-typed-search'
import { ProjectEmpty } from '../components/ProjectEmpty'
import type { OwnInBar } from '../components/FrameBar'
import { FoundCount, FoundElsewhere, LineSearch, SEARCH_CHARS, useHasSearch } from '../components/ListSearch'
import { ProjectFrame } from '../components/ProjectFrame'
import { ShellLink, SkeletonRows, SpecsProblemNotice } from '../components/parts'
import { SPECS_PANEL } from '../components/SpecsScreen'
import { fileNameOf } from '../demands/model'
import { useProjectEventsOf } from '../design-docs/links-store'
import { useNewScreens } from '../hooks/useNewScreens'
import { useOneAction } from '../hooks/useOneAction'
import { useInAddress } from '../hooks/useInAddress'
import { WithProject } from '../pages/ProjectHomePage'
import { changePath, newChangePath, urgentFixesPath, urgentFixPath } from '../paths'
import { spreadsheetQuery } from '../spreadsheet'
import { quarterWords, STATE_KEYS as FIX_STATE_KEYS } from '../urgent/model'
import { useVersionTimes } from '../versions/parts'
import { ChangeSettingsDialog } from './dialogs'
import { changeProblem, costWords, countOf, FILTER_KEYS, shownState, STATE_FILTERS, requestFiltersOf, requestFiltersSearch, type RequestFilters, type StateFilter } from './model'
import { ChangeStateBadge, LINK, useCosts, type ChangesClient } from './parts'

const PAGE = 25
type Place = { orgSlug: string; projectKey: string }

export function ChangeRow({ request: r, at }: { request: ChangeRequestSummary; at: Place }) {
  const { t } = useTranslation()
  const { dateTime } = useVersionTimes()
  const costs = useCosts()
  const facts = [
    r.askedBy ? t('specs.changes.askedBy', { name: r.askedBy }) : null,
    r.effortDays === null ? null : costs.effort(r.effortDays),
    r.cost === null ? null : costs.cost(r.cost),
    costs.date(r),
    r.doneAt ? t('specs.changes.list.done', { time: dateTime(r.doneAt) }) : r.decidedAt ? t('specs.changes.list.decided', { time: dateTime(r.decidedAt) }) : r.sentAt ? t('specs.changes.list.sent', { time: dateTime(r.sentAt) }) : t('specs.changes.list.written', { time: dateTime(r.createdAt) }),
  ].filter((x): x is string => x !== null)
  return (
    <li className="flex min-w-0 flex-col gap-1.5 px-4 py-4 sm:px-5" data-change-row={r.key} data-change-row-state={shownState(r)}>
      <div className="flex min-w-0 flex-wrap items-baseline gap-x-2 gap-y-1">
        <ShellLink href={changePath(at.orgSlug, at.projectKey, r.number)} className="inline-flex min-w-0 flex-wrap items-baseline gap-x-2 text-label underline-offset-2 hover:underline" data-change-link="">
          <span className="font-mono text-label-sm">{r.key}</span>
          <span className="min-w-0 font-semibold wrap-anywhere" {...nameProps(r.title, 200)} />
        </ShellLink>
        <ChangeStateBadge state={shownState(r)} />
        {r.myTurn && <span className="rounded bg-accent-tint px-1.5 py-0.5 text-label-sm font-medium text-accent" data-change-my-turn="">{t('specs.changes.list.myTurn')}</span>}
      </div>
      <p className="min-w-0 text-label-sm wrap-anywhere text-foreground/70" dir="auto">{facts.join(' · ')}</p>
    </li>
  )
}

/** What the requests of each quarter came to: asked for, accepted and refused, with the effort, the cost and the urgent fixes. */
export function QuarterTable({ quarters }: { quarters: readonly ChangeRequestQuarter[] }) {
  const { t, i18n } = useTranslation()
  const id = useId()
  if (quarters.length === 0) return null
  const locale = i18n.language || 'en'
  const cell = 'px-3 py-2 text-right align-top tabular-nums'
  return (
    <section className="flex min-w-0 flex-col gap-2" aria-labelledby={`${id}-title`}>
      <h3 id={`${id}-title`} className="text-label font-semibold">{t('specs.changes.quarters.title')}</h3>
      <p className="max-w-3xl text-label-sm text-foreground/70">{t('specs.changes.quarters.intro')}</p>
      <div className={`${SPECS_PANEL} overflow-x-auto focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent`} tabIndex={0} role="region" aria-labelledby={`${id}-title`} data-change-quarters={quarters.length}>
        <table className="w-full text-label-sm">
          <thead>
            <tr className="border-b border-border text-foreground/70">
              <th scope="col" className="px-3 py-2 text-left font-medium">{t('specs.changes.quarters.quarter')}</th>
              {(['requests', 'effort', 'accepted', 'acceptedEffort', 'acceptedCost', 'refused', 'postponed', 'urgentFixes'] as const).map((c) => <th key={c} scope="col" className="px-3 py-2 text-right font-medium">{t(QUARTER_KEYS[c])}</th>)}
            </tr>
          </thead>
          <tbody className="divide-y divide-border">
            {quarters.map((q) => (
              <tr key={q.quarter} data-change-quarter={q.quarter}>
                <th scope="row" className="px-3 py-2 text-left align-top font-medium whitespace-nowrap">{quarterWords(q.quarter)}</th>
                <td className={cell}>{formatNumber(q.requests, { locale })}</td>
                <td className={cell}>{formatNumber(q.effortDays, { locale })}</td>
                <td className={cell}>{formatNumber(q.accepted, { locale })}</td>
                <td className={cell}>{formatNumber(q.acceptedEffortDays, { locale })}</td>
                <td className={cell}>{q.acceptedCost.map((c) => <span key={c.currency} className="block whitespace-nowrap">{costWords(c, locale)}</span>)}</td>
                <td className={cell}>{formatNumber(q.refused, { locale })}</td>
                <td className={cell}>{formatNumber(q.postponed, { locale })}</td>
                <td className={cell}>{formatNumber(q.urgentFixes, { locale })}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </section>
  )
}

const QUARTER_KEYS = {
  requests: 'specs.changes.quarters.requests',
  effort: 'specs.changes.quarters.effort',
  accepted: 'specs.changes.quarters.accepted',
  acceptedEffort: 'specs.changes.quarters.acceptedEffort',
  acceptedCost: 'specs.changes.quarters.acceptedCost',
  refused: 'specs.changes.quarters.refused',
  postponed: 'specs.changes.quarters.postponed',
  urgentFixes: 'specs.changes.quarters.urgentFixes',
} as const

/** What changed without a request, beside them. */
export function UrgentFixesBeside({ fixes, at }: { fixes: readonly ChangeRequestUrgentFix[]; at: Place }) {
  const { t } = useTranslation()
  const id = useId()
  if (fixes.length === 0) return null
  return (
    <section className="flex min-w-0 flex-col gap-2" aria-labelledby={`${id}-title`}>
      <h3 id={`${id}-title`} className="text-label font-semibold">{t('specs.changes.urgent.title')}</h3>
      <p className="max-w-3xl text-label-sm text-foreground/70">{t('specs.changes.urgent.intro')} <ShellLink href={urgentFixesPath(at.orgSlug, at.projectKey)} className={LINK}>{t('specs.changes.urgent.all')}</ShellLink></p>
      <ul className={`${SPECS_PANEL} divide-y divide-border`} data-change-urgent-fixes={fixes.length}>
        {fixes.map((f) => (
          <li key={f.id} className="flex min-w-0 flex-wrap items-baseline gap-x-2 gap-y-1 px-4 py-3 text-label-sm sm:px-5" data-change-urgent-fix={f.state}>
            <ShellLink href={urgentFixPath(at.orgSlug, at.projectKey, f.id)} className={`${LINK} line-clamp-2`}><span dir="auto">{f.text}</span></ShellLink>
            <span className="text-foreground/70">{t(FIX_STATE_KEYS[f.state])} · {formatDate(f.recordedAt)}</span>
          </li>
        ))}
      </ul>
    </section>
  )
}

/**
 * Whether reopening needs a request, as it holds now. While the kill switch is off the page is still read at its address,
 * and reopening asks for no request then: it says that, not the project's setting.
 */
export function RequiredNote({ required, hasFrozen, on }: { required: boolean; hasFrozen: boolean; on: boolean }) {
  const { t } = useTranslation()
  if (!on) return <p className="max-w-3xl text-label-sm font-medium" data-change-off="">{t('specs.changes.offNote')}</p>
  if (!required) return null
  return <p className="max-w-3xl text-label-sm font-medium" data-change-required-on="">{t(hasFrozen ? 'specs.changes.requiredOn' : 'specs.changes.requiredLater')}</p>
}

/** The states that leave some of the requests and not all, for the line above the list of the new screens; the one that is chosen stays. */
export const statesToChoose = (counts: ChangeRequestList['counts'], chosen: StateFilter): readonly StateFilter[] => {
  const all = countOf(counts, 'all')
  const states = STATE_FILTERS.filter((s) => s === 'all' || s === chosen || (countOf(counts, s) > 0 && countOf(counts, s) < all))
  return states.length > 1 ? states : []
}

type List = { status: 'loading' } | { status: 'error'; error: unknown } | { status: 'ready'; value: ChangeRequestList; /** What it is the answer to. */ asked: RequestFilters; loadingMore: boolean; moreError: unknown }

const asked = ({ state, q }: RequestFilters) => ({ state, ...(q ? { q } : {}) })

function Changes({ org, project, client }: { org: CurrentOrg; project: SpecProjectDetail; client: ChangesClient }) {
  const { t } = useTranslation()
  const newScreens = useNewScreens()
  const id = useId()
  const [filter, setFilter] = useInAddress(requestFiltersOf, requestFiltersSearch)
  const [typed, setTyped] = useTypedSearch(filter.q, (q) => setFilter((now) => ({ ...now, q })))
  const [list, setList] = useState<List>({ status: 'loading' })
  const [isSetting, setSetting] = useState(false)
  const [said, setSaid] = useState('')
  const csv = useOneAction(changeProblem)
  const reads = useRef(0)
  const on = useFlag('specs.change_requests', org.orgId)
  const at: Place = { orgSlug: org.slug, projectKey: project.key }

  const read = useCallback(
    async (quiet: boolean) => {
      const mine = ++reads.current
      try {
        const value = await client.call('specs.changeRequests.list', { params: { orgId: org.orgId, projectId: project.id }, query: { ...asked(filter), limit: PAGE } })
        if (mine === reads.current) setList({ status: 'ready', value, asked: filter, loadingMore: false, moreError: null })
      } catch (error) {
        // a quiet read that failed leaves the list as it is: the next change or a visit reads it again
        if (mine === reads.current && !quiet) setList({ status: 'error', error })
      }
    },
    [client, filter, org.orgId, project.id],
  )
  useEffect(() => {
    void read(false)
    return () => {
      reads.current += 1
    }
  }, [read])
  useProjectEventsOf(org.orgId, project.id, (event) => event.type === 'change_request.changed' || event.type.startsWith('urgent_fix.'), () => void read(true))

  async function more() {
    if (list.status !== 'ready' || !list.value.nextCursor || list.loadingMore) return
    const mine = reads.current
    setList({ ...list, loadingMore: true, moreError: null })
    try {
      const page = await client.call('specs.changeRequests.list', { params: { orgId: org.orgId, projectId: project.id }, query: { ...asked(filter), limit: PAGE, cursor: list.value.nextCursor } })
      if (mine === reads.current) setList((now) => (now.status === 'ready' ? { ...now, value: { ...page, items: [...now.value.items, ...page.items.filter((r) => !now.value.items.some((i) => i.id === r.id))] }, loadingMore: false, moreError: null } : now))
    } catch (moreError) {
      if (mine === reads.current) setList((now) => (now.status === 'ready' ? { ...now, loadingMore: false, moreError } : now))
    }
  }
  const download = () =>
    void csv.run(async () => {
      const res = await client.download('specs.changeRequests.export', { params: { orgId: org.orgId, projectId: project.id }, query: spreadsheetQuery() })
      saveBlobAs(await res.blob(), fileNameOf(res.headers.get('content-disposition'), `${project.key}-change-requests.csv`))
    })

  const value = list.status === 'ready' ? list.value : null
  const total = value ? countOf(value.counts, 'all') : 0
  const mayExport = value !== null && (total > 0 || filter.q !== '' || value.urgentFixes.length > 0)
  const states = !newScreens ? STATE_FILTERS : value ? statesToChoose(value.counts, filter.state) : []
  const hasSearch = useHasSearch(total, typed)
  const isAnswer = list.status === 'ready' && list.asked === filter
  const own: OwnInBar = {
    fact: t('specs.changes.fact'),
    action: value !== null && value.mayCreate && { id: 'new', label: t('specs.changes.new'), icon: Plus, href: newChangePath(org.slug, project.key), data: { 'data-change-new-open': '' } },
    entries: [
      mayExport && { id: 'export', label: t(csv.busy ? 'specs.changes.exporting' : 'specs.changes.exportCsv'), icon: Download, busy: csv.busy, data: { 'data-change-export': '' }, onSelect: download },
      value !== null && value.mayChangeSettings && { id: 'settings', label: t('specs.changes.settings.open'), icon: Settings, data: { 'data-change-settings-open': '' }, onSelect: () => setSetting(true) },
    ],
  }

  return (
    <ProjectFrame orgSlug={org.slug} project={project} current="changes" own={own}>
      <section className={`flex min-w-0 flex-col ${newScreens ? 'gap-2.5' : 'gap-5'}`} aria-labelledby={`${id}-title`} data-change-requests="">
        {newScreens ? (
          <h2 id={`${id}-title`} className="sr-only">{t('specs.changes.title')}</h2>
        ) : (
          <div className="specs-intro flex min-w-0 flex-wrap items-start justify-between gap-3">
            <div className="flex min-w-0 flex-1 basis-80 flex-col gap-1">
              <h2 id={`${id}-title`} className="text-xl font-semibold tracking-tight">{t('specs.changes.title')}</h2>
              <p className="max-w-3xl text-label-sm text-foreground/70">{t('specs.changes.intro')}</p>
              {value && <RequiredNote required={value.settings.required} hasFrozen={value.hasFrozen} on={on} />}
            </div>
            {value && (
              <div className="flex min-w-0 flex-wrap gap-2">
                {value.mayCreate && <ShellLink href={newChangePath(org.slug, project.key)} className={PRIMARY_BUTTON_CLASS} data-change-new-open="">{t('specs.changes.new')}</ShellLink>}
                {mayExport && <SecondaryButton className="gap-1.5" onClick={download} disabled={csv.busy} aria-busy={csv.busy} data-change-export=""><Download aria-hidden="true" className="size-4 shrink-0" />{t(csv.busy ? 'specs.changes.exporting' : 'specs.changes.exportCsv')}</SecondaryButton>}
                {value.mayChangeSettings && <SecondaryButton onClick={() => setSetting(true)} data-change-settings-open="">{t('specs.changes.settings.open')}</SecondaryButton>}
              </div>
            )}
          </div>
        )}
        {newScreens && value && <RequiredNote required={value.settings.required} hasFrozen={value.hasFrozen} on={on} />}
        <SpecsProblemNotice problem={csv.problem} />
        <p role="status" className={said ? 'text-label-sm' : 'sr-only'} data-changes-said="">{said}</p>
        {(states.length > 0 || hasSearch) && <div className="flex min-w-0 flex-wrap items-center gap-2">
          {states.length > 0 && <div role="group" aria-label={t('specs.changes.filter.label')} data-specs-segments={newScreens ? 'compact' : 'filter'} className="flex min-w-0 flex-wrap gap-1">
            {states.map((s) => (
              <button
                key={s}
                type="button"
                aria-pressed={filter.state === s}
                onClick={() => setFilter({ ...filter, state: s })}
                className={`${newScreens ? 'min-h-8 py-1' : 'min-h-9 py-1.5'} px-3 text-label-sm font-medium focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent ${filter.state === s ? 'bg-accent-tint text-accent' : 'text-muted-foreground hover:bg-fill-hover hover:text-foreground'}`}
                data-change-filter={s}
              >
                {value ? t('specs.openPoints.filter.count', { state: t(FILTER_KEYS[s]), n: countOf(value.counts, s) }) : t(FILTER_KEYS[s])}
              </button>
            ))}
          </div>}
          {hasSearch && <LineSearch id={`${id}-q`} label={t('specs.changes.filter.search')} placeholder={t('specs.search.inList.hint', { key: 'CR-12' })} value={typed} maxLength={SEARCH_CHARS} onChange={(event) => setTyped(event.target.value)} data-change-search="" />}
          <FoundCount found={filter.q !== '' && value && isAnswer ? countOf(value.counts, filter.state) : null} />
        </div>}
        {list.status === 'loading' && <SkeletonRows rows={3} label={t('specs.changes.loading')} />}
        {list.status === 'error' && <SpecsProblemNotice problem={changeProblem(list.error)} onRetry={() => { setList({ status: 'loading' }); void read(false) }} />}
        {value && value.items.length === 0 && (
          <ProjectEmpty icon={GitPullRequestArrow} data-changes-empty={filter.q !== '' ? 'search' : total === 0 ? 'none' : 'filter'}>
            {filter.q !== '' && total > 0 ? (
              <FoundElsewhere count={total} onShow={() => setFilter({ ...filter, state: 'all' })} />
            ) : (
              <p className="max-w-xl text-label-sm text-muted-foreground">{t(filter.q !== '' ? 'specs.search.inList.none' : total > 0 ? 'specs.changes.emptyFilter' : value.mayCreate ? 'specs.changes.emptyWriter' : 'specs.changes.empty')}</p>
            )}
          </ProjectEmpty>
        )}
        {value && value.items.length > 0 && <ul className={`${SPECS_PANEL} divide-y divide-border`} aria-labelledby={`${id}-title`} data-changes-list={value.items.length}>{value.items.map((r) => <ChangeRow key={r.id} request={r} at={at} />)}</ul>}
        {list.status === 'ready' && list.moreError != null && <SpecsProblemNotice problem={changeProblem(list.moreError)} />}
        {list.status === 'ready' && list.value.nextCursor && <SecondaryButton className="self-center" onClick={() => void more()} disabled={list.loadingMore} data-changes-more="">{t(list.loadingMore ? 'specs.changes.loading' : 'specs.changes.list.more')}</SecondaryButton>}
        {value && <QuarterTable quarters={value.quarters} />}
        {value && <UrgentFixesBeside fixes={value.urgentFixes} at={at} />}
      </section>
      {isSetting && value && (
        <ChangeSettingsDialog
          client={client}
          orgId={org.orgId}
          projectId={project.id}
          settings={value.settings}
          hasFrozen={value.hasFrozen}
          onClose={() => setSetting(false)}
          onSaved={() => {
            setSetting(false)
            setSaid(t('specs.changes.said.settings'))
            void read(true)
          }}
        />
      )}
    </ProjectFrame>
  )
}

export default function ChangeRequestsPage({ projectKey, client = platform }: { projectKey: string; client?: ChangesClient }) {
  return <WithProject projectKey={projectKey} client={client} render={(org, project) => <Changes key={`${org.orgId}:${project.id}`} org={org} project={project} client={client} />} />
}
