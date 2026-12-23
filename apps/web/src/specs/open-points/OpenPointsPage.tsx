/**
 * A project's open points, `/o/:orgSlug/specs/:projectKey/open-points` (REG-1): what is not settled, the next due date
 * first, with both sides of a contradiction beside each other, what the team goes on with of an assumption (REG-4), and
 * the rules of features that look wrong (RUL-4), where the answer can be asked for too: what stays as it is, and why.
 * The state is chosen above the list (with how many each has); the kind, the owner and the spec beside it. All of it lives in the address, so a link, a reload and Back show the same list.
 *
 * Every role reads the list. Commenters and above add a point; everything else happens on the point's own page. The list
 * is read again when someone changes a point.
 */
import { useCallback, useEffect, useId, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { OPEN_POINT_KINDS, RULE_VERDICTS, type OpenPoint, type OpenPointKind, type OpenPointList, type RuleVerdict, type SpecProjectDetail } from '@nexgile/platform-client'
import { CircleHelp } from 'lucide-react'
import { PrimaryButton, SecondaryButton } from '../../pages/page-parts'
import { nameProps } from '../../shell/display'
import { useFlag } from '../../shell/flags'
import type { CurrentOrg } from '../../shell/OrgRoute'
import { platform } from '../../shell/platform'
import { navigateShell } from '../../shell/router'
import { useSession } from '../../shell/session'
import { ProjectEmpty } from '../components/ProjectEmpty'
import { ProjectFrame } from '../components/ProjectFrame'
import { ShellLink, SkeletonRows, SpecsProblemNotice } from '../components/parts'
import { SPECS_PANEL } from '../components/SpecsScreen'
import { useProjectEventsOf } from '../design-docs/links-store'
import { useProjectSpecs, type SpecsClient } from '../hooks/useSpecsProject'
import { WithProject } from '../pages/ProjectHomePage'
import { openPointPath } from '../paths'
import { AddPointDialog } from './AddPointDialog'
import { askAboutPoints, FIND_CONTRADICTIONS, usePointsAgent } from './agent'
import { countOf, hasPointFilters, isOverdue, POINT_KIND_KEYS, POINT_STATE_KEYS, pointFiltersOf, pointFiltersSearch, pointListQuery, pointProblem, pointRights, statesOf, VERDICT_KEYS, withKind, withVerdict, type PointFilters } from './model'
import { BugLink, RuleWords } from './RuleOfPoint'
import { AssumptionTexts, DueText, FIELD, PointKindBadge, PointStateBadge, SideCards, useLinkWords, useMembers, type Members, type Place } from './parts'

export type PointsList = { status: 'loading' } | { status: 'error'; error: unknown } | ({ status: 'ready'; loadingMore: boolean; moreError: unknown } & OpenPointList)

export function PointRow({ point, at, now }: { point: OpenPoint; at: Place; now: number }) {
  const { t } = useTranslation()
  const words = useLinkWords()
  const about = point.links.slice(0, 3).map((l) => words(l, at).name)
  return (
    <li className="flex min-w-0 flex-col gap-3 px-4 py-4 sm:px-5" data-point-row={point.key} data-point-state={point.state} data-point-overdue={isOverdue(point, now) || undefined}>
      <div className="flex min-w-0 flex-wrap items-baseline gap-x-2 gap-y-1">
        <ShellLink href={openPointPath(at.orgSlug, at.projectKey, point.number)} className="inline-flex min-w-0 flex-wrap items-baseline gap-x-2 text-label underline-offset-2 hover:underline" data-point-link="">
          <span className="font-mono text-label-sm">{point.key}</span>
          <span className="min-w-0 font-semibold wrap-anywhere" {...nameProps(point.title, 300)} />
        </ShellLink>
        <PointKindBadge kind={point.kind} />
        <PointStateBadge state={point.state} />
      </div>
      {point.rule && (
        <div className="flex min-w-0 flex-col gap-0.5">
          <span className="text-label-sm font-medium">{t('specs.openPoints.rule.today')}</span>
          <RuleWords rule={{ ref: point.rule.ref, text: point.rule.now ?? point.rule.text }} short />
        </div>
      )}
      {point.kind === 'assumption' ? <AssumptionTexts point={point} short /> : <SideCards point={point} at={at} short />}
      {point.verdict && point.state !== 'dismissed' && (
        <p className="min-w-0 text-label-sm wrap-anywhere" data-point-verdict={point.verdict}>
          <span className="font-medium">{t(VERDICT_KEYS[point.verdict])}</span>
          {point.fix?.bug && <> <BugLink bug={point.fix.bug} at={at} /></>}
          {point.verdict === 'keep' && point.decision?.reason && <span className="line-clamp-3" dir="auto">{t('specs.openPoints.because', { reason: point.decision.reason })}</span>}
        </p>
      )}
      {point.decision?.decision && point.verdict !== 'keep' && <p className="line-clamp-3 min-w-0 text-label-sm wrap-anywhere" dir="auto" data-point-decision="">{t(point.verdict === 'fix' ? 'specs.openPoints.list.right' : point.state === 'decided' ? 'specs.openPoints.list.decision' : 'specs.openPoints.list.holds', { text: point.decision.decision })}</p>}
      <p className="flex min-w-0 flex-wrap gap-x-4 gap-y-1 text-label-sm text-foreground/70">
        <span data-point-owner="">{point.ownerId ? t('specs.openPoints.list.owner', { name: point.ownerName ?? t('specs.members.unnamed') }) : t('specs.openPoints.list.noOwner')}</span>
        <DueText point={point} now={now} />
        {about.length > 0 && <span className="min-w-0 wrap-anywhere" data-point-about="">{t('specs.openPoints.list.about', { names: about.join(', ') })}{point.links.length > about.length && ` ${t('specs.openPoints.list.aboutMore', { count: point.links.length - about.length })}`}</span>}
      </p>
    </li>
  )
}

export interface PointFiltersBarProps {
  filters: PointFilters
  counts: OpenPointList['counts'] | null
  members: Members
  specs: ReadonlyArray<{ id: string; title: string }>
  me: string
  onFilters(next: PointFilters): void
}

export function PointFiltersBar({ filters, counts, members, specs, me, onFilters }: PointFiltersBarProps) {
  const { t } = useTranslation()
  const id = useId()
  const owner = filters.owner === me ? 'me' : filters.owner
  return (
    <div className="flex min-w-0 flex-col gap-3 lg:flex-row lg:items-end lg:justify-between" data-point-filters="">
      <div role="group" aria-label={t('specs.openPoints.filter.state')} className="flex min-w-0 flex-wrap gap-1">
        {statesOf(filters.kind).map((state) => (
          <button
            key={state}
            type="button"
            aria-pressed={filters.state === state}
            onClick={() => onFilters({ ...filters, state })}
            className={`min-h-9 rounded-lg px-3 py-1.5 text-label-sm font-medium focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent ${filters.state === state ? 'bg-accent-tint text-accent' : 'text-muted-foreground hover:bg-fill-hover hover:text-foreground'}`}
            data-point-filter-state={state}
          >
            {counts ? t('specs.openPoints.filter.count', { state: t(POINT_STATE_KEYS[state]), n: countOf(counts, state) }) : t(POINT_STATE_KEYS[state])}
          </button>
        ))}
      </div>
      <div className="grid min-w-0 grid-cols-1 gap-3 sm:grid-cols-2 lg:w-xl lg:shrink-0 lg:grid-cols-3">
        {OPEN_POINT_KINDS.length > 1 && (
          <div className="flex min-w-0 flex-col gap-1">
            <label htmlFor={`${id}-kind`} className="text-label-sm font-medium">{t('specs.openPoints.filter.kind')}</label>
            <select id={`${id}-kind`} value={filters.kind ?? ''} onChange={(e) => onFilters(withKind(filters, (e.target.value || null) as OpenPointKind | null))} className={FIELD} data-point-filter-kind="">
              <option value="">{t('specs.openPoints.filter.anyKind')}</option>
              {OPEN_POINT_KINDS.map((k) => <option key={k} value={k}>{t(POINT_KIND_KEYS[k])}</option>)}
            </select>
          </div>
        )}
        {filters.kind === 'behaviour' && (
          <div className="flex min-w-0 flex-col gap-1">
            <label htmlFor={`${id}-verdict`} className="text-label-sm font-medium">{t('specs.openPoints.filter.verdict')}</label>
            <select id={`${id}-verdict`} value={filters.verdict ?? ''} onChange={(e) => onFilters(withVerdict(filters, (e.target.value || null) as RuleVerdict | null))} className={FIELD} data-point-filter-verdict="">
              <option value="">{t('specs.openPoints.filter.anyVerdict')}</option>
              {RULE_VERDICTS.map((v) => <option key={v} value={v}>{t(VERDICT_KEYS[v])}</option>)}
            </select>
          </div>
        )}
        <div className="flex min-w-0 flex-col gap-1">
          <label htmlFor={`${id}-owner`} className="text-label-sm font-medium">{t('specs.openPoints.owner.label')}</label>
          <select id={`${id}-owner`} value={owner ?? 'any'} onChange={(e) => onFilters({ ...filters, owner: e.target.value === 'any' ? null : e.target.value || 'none' })} className={FIELD} data-point-filter-owner="">
            <option value="any">{t('specs.openPoints.filter.anyOwner')}</option>
            <option value="me">{t('specs.openPoints.owner.me')}</option>
            <option value="none">{t('specs.openPoints.owner.nobody')}</option>
            {members.filter((m) => m.userId !== me).map((m) => <option key={m.userId} value={m.userId}>{m.displayName ?? t('specs.members.unnamed')}</option>)}
            {owner && owner !== 'me' && owner !== 'none' && !members.some((m) => m.userId === owner) && <option value={owner}>{t('specs.members.unnamed')}</option>}
          </select>
        </div>
        <div className="flex min-w-0 flex-col gap-1">
          <label htmlFor={`${id}-spec`} className="text-label-sm font-medium">{t('specs.openPoints.filter.spec')}</label>
          <select id={`${id}-spec`} value={filters.spec ?? ''} onChange={(e) => onFilters({ ...filters, spec: e.target.value || null })} className={FIELD} data-point-filter-spec="">
            <option value="">{t('specs.openPoints.filter.anySpec')}</option>
            {specs.map((s) => <option key={s.id} value={s.id}>{s.title}</option>)}
            {filters.spec && !specs.some((s) => s.id === filters.spec) && <option value={filters.spec}>{t('specs.project.activity.aSpec')}</option>}
          </select>
        </div>
      </div>
    </div>
  )
}

/** The rows, or why there are none. */
export function PointsSection({ list, filters, at, now, mayAdd, onMore, onRetry }: { list: PointsList; filters: PointFilters; at: Place; now: number; mayAdd: boolean; onMore(): void; onRetry(): void }) {
  const { t } = useTranslation()
  if (list.status === 'loading') return <SkeletonRows rows={3} label={t('specs.openPoints.loading')} />
  if (list.status === 'error') return <SpecsProblemNotice problem={pointProblem(list.error)} onRetry={onRetry} />
  if (list.items.length === 0) {
    const none = countOf(list.counts, 'all') === 0 && !hasPointFilters(filters)
    return (
      <ProjectEmpty icon={CircleHelp} data-points-empty={none ? 'none' : 'filter'}>
        <p className="max-w-xl text-label-sm text-muted-foreground">{t(none ? (mayAdd ? 'specs.openPoints.emptyWriter' : 'specs.openPoints.empty') : 'specs.openPoints.emptyFilter')}</p>
      </ProjectEmpty>
    )
  }
  return (
    <>
      <ul className={`${SPECS_PANEL} divide-y divide-border`} aria-label={t('specs.openPoints.title')} data-points-list={list.items.length}>
        {list.items.map((p) => <PointRow key={p.id} point={p} at={at} now={now} />)}
      </ul>
      {list.moreError != null && <SpecsProblemNotice problem={pointProblem(list.moreError)} />}
      {list.nextCursor && <SecondaryButton className="self-center" onClick={onMore} disabled={list.loadingMore} aria-disabled={list.loadingMore} data-points-more="">{t(list.loadingMore ? 'specs.openPoints.loading' : 'specs.openPoints.list.more')}</SecondaryButton>}
    </>
  )
}

const searchNow = () => (typeof window === 'undefined' ? '' : window.location.search)

function Points({ org, project, client }: { org: CurrentOrg; project: SpecProjectDetail; client: SpecsClient }) {
  const { t } = useTranslation()
  const id = useId()
  const me = useSession().session?.user.id ?? ''
  const [filters, setFilters] = useState<PointFilters>(() => pointFiltersOf(searchNow()))
  const [list, setList] = useState<PointsList>({ status: 'loading' })
  const [adding, setAdding] = useState(false)
  const reads = useRef(0)
  const members = useMembers(org, project.id, client)
  const specs = useProjectSpecs(org.orgId, project.id, client).snapshot.items
  const rights = pointRights(project.allowed)
  const on = useFlag('specs.open_points', org.orgId)
  const agent = usePointsAgent(org.orgId)
  const at: Place = { orgId: org.orgId, orgSlug: org.slug, projectKey: project.key }

  const read = useCallback(
    async (quiet: boolean) => {
      const mine = ++reads.current
      if (!quiet) setList((now) => (now.status === 'ready' ? now : { status: 'loading' }))
      try {
        const page = await client.call('specs.openPoints.list', { params: { orgId: org.orgId, projectId: project.id }, query: pointListQuery(filters) })
        if (mine === reads.current) setList({ status: 'ready', ...page, loadingMore: false, moreError: null })
      } catch (error) {
        // a quiet read that failed leaves the list as it is: the next change or a visit reads it again
        if (mine === reads.current && !quiet) setList({ status: 'error', error })
      }
    },
    [client, filters, org.orgId, project.id],
  )
  useEffect(() => {
    void read(false)
    return () => {
      reads.current += 1
    }
  }, [read])
  useProjectEventsOf(org.orgId, project.id, (event) => event.type === 'open_point.changed', () => void read(true))

  useEffect(() => {
    const url = `${window.location.pathname}${pointFiltersSearch(filters)}${window.location.hash}`
    if (url !== `${window.location.pathname}${window.location.search}${window.location.hash}`) window.history.replaceState(window.history.state, '', url)
  }, [filters])
  useEffect(() => {
    const onPop = () => setFilters(pointFiltersOf(searchNow()))
    window.addEventListener('popstate', onPop)
    return () => window.removeEventListener('popstate', onPop)
  }, [])

  async function more() {
    if (list.status !== 'ready' || !list.nextCursor || list.loadingMore) return
    const mine = reads.current
    setList({ ...list, loadingMore: true, moreError: null })
    try {
      const page = await client.call('specs.openPoints.list', { params: { orgId: org.orgId, projectId: project.id }, query: pointListQuery(filters, list.nextCursor) })
      if (mine === reads.current) setList((now) => (now.status === 'ready' ? { ...now, items: [...now.items, ...page.items.filter((p) => !now.items.some((i) => i.id === p.id))], nextCursor: page.nextCursor, loadingMore: false } : now))
    } catch (moreError) {
      if (mine === reads.current) setList((now) => (now.status === 'ready' ? { ...now, loadingMore: false, moreError } : now))
    }
  }

  return (
    <ProjectFrame orgSlug={org.slug} project={project} current="openPoints">
      <section className="flex min-w-0 flex-col gap-5" aria-labelledby={`${id}-title`} data-open-points="">
        <div className="flex min-w-0 flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
          <div className="flex min-w-0 flex-col gap-1">
            <h2 id={`${id}-title`} className="text-xl font-semibold tracking-tight">{t('specs.openPoints.title')}</h2>
            <p className="max-w-3xl text-label-sm text-foreground/70">{t('specs.openPoints.intro')}</p>
          </div>
          {rights.comment && on && (
            <div className="flex flex-wrap gap-2 sm:shrink-0 sm:justify-end">
              {agent.find && <SecondaryButton onClick={(e) => void askAboutPoints({ orgId: org.orgId, projectId: project.id }, t('specs.openPoints.agent.findRequest'), FIND_CONTRADICTIONS, e.currentTarget)} data-points-find="">{t('specs.openPoints.agent.find')}</SecondaryButton>}
              <PrimaryButton onClick={() => setAdding(true)} data-point-add="">{t('specs.openPoints.add.open')}</PrimaryButton>
            </div>
          )}
        </div>
        <PointFiltersBar filters={filters} counts={list.status === 'ready' ? list.counts : null} members={members} specs={specs} me={me} onFilters={setFilters} />
        <PointsSection list={list} filters={filters} at={at} now={Date.now()} mayAdd={rights.comment} onMore={() => void more()} onRetry={() => void read(false)} />
      </section>
      {adding && (
        <AddPointDialog
          client={client}
          at={at}
          projectId={project.id}
          members={members}
          specs={specs}
          me={me}
          rights={rights}
          specId={filters.spec}
          kind={filters.kind}
          onClose={() => setAdding(false)}
          onAdded={(point) => navigateShell(openPointPath(org.slug, project.key, point.number))}
        />
      )}
    </ProjectFrame>
  )
}

export default function OpenPointsPage({ projectKey, client = platform }: { projectKey: string; client?: SpecsClient }) {
  return <WithProject projectKey={projectKey} client={client} render={(org, project) => <Points key={`${org.orgId}:${project.id}`} org={org} project={project} client={client} />} />
}
